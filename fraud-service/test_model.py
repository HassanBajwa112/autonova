import json
import threading
import unittest
import urllib.request
from http.server import ThreadingHTTPServer

from model import FEATURES, FLAG_THRESHOLD, IsolationForest, rule_signals, score_event
from server import Handler

NORMAL_TRANSFER = dict(
    account_age_days=120, events_24h=1, events_7d=2, vehicle_age_hours=3000,
    vehicle_transfers_30d=1, counterparty_age_days=90, off_hours=0,
)
SUSPICIOUS_TRANSFER = dict(
    account_age_days=0.2, events_24h=6, events_7d=14, vehicle_age_hours=2,
    vehicle_transfers_30d=4, counterparty_age_days=0.1, off_hours=1,
)


class ScoringTests(unittest.TestCase):
    def test_normal_activity_is_not_flagged(self):
        result = score_event("transfer_requested", NORMAL_TRANSFER, [])
        self.assertLess(result.score, FLAG_THRESHOLD)
        self.assertFalse(result.flagged)

    def test_suspicious_transfer_is_flagged_with_reasons(self):
        result = score_event("transfer_requested", SUSPICIOUS_TRANSFER, [])
        self.assertGreaterEqual(result.score, 0.8)
        self.assertTrue(result.flagged)
        self.assertEqual(result.level, "high")
        joined = " ".join(result.reasons)
        self.assertIn("within 24 hours of being registered", joined)
        self.assertIn("created less than a day ago", joined)

    def test_scores_are_deterministic(self):
        a = score_event("transfer_requested", SUSPICIOUS_TRANSFER, [])
        b = score_event("transfer_requested", SUSPICIOUS_TRANSFER, [])
        self.assertEqual(a.score, b.score)

    def test_registration_and_tax_are_not_penalised_for_vehicle_age(self):
        fresh = dict(NORMAL_TRANSFER, vehicle_age_hours=0)
        self.assertFalse(score_event("vehicle_registered", fresh, []).flagged)
        self.assertFalse(score_event("tax_paid", fresh, []).flagged)

    def test_history_shapes_what_counts_as_normal(self):
        busy = dict(NORMAL_TRANSFER, events_24h=3, events_7d=8)
        history = [dict(busy) for _ in range(300)]  # this wallet is always busy
        with_history = score_event("tax_paid", busy, history)
        without = score_event("tax_paid", busy, [])
        self.assertLessEqual(with_history.score, without.score)

    def test_bad_history_rows_are_ignored(self):
        result = score_event("tax_paid", NORMAL_TRANSFER, [{"account_age_days": "oops"}, {}])
        self.assertIn(result.engine, ("isolation-forest",))

    def test_rules_explain_each_signal(self):
        weight, reasons = rule_signals("transfer_requested", SUSPICIOUS_TRANSFER)
        self.assertEqual(weight, 1.0)
        self.assertGreaterEqual(len(reasons), 5)


class ForestTests(unittest.TestCase):
    def test_outlier_scores_higher_than_inliers(self):
        rows = [
            [float(20 + i % 30), float(1 + i % 3), float(2 + i % 4), float(100 + (i * 7) % 400), float(i % 2), float(15 + (i * 3) % 60), 0.0 if i % 25 else 1.0]
            for i in range(240)
        ]
        forest = IsolationForest(trees=100).fit(rows)
        inlier = forest.score([35.0, 2.0, 3.0, 250.0, 1.0, 40.0, 0.0])
        outlier = forest.score([0.0, 12.0, 30.0, 0.0, 6.0, 0.0, 1.0])
        self.assertGreater(outlier, inlier)
        self.assertGreater(outlier, 0.55)


class HttpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        cls.port = cls.server.server_address[1]
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def _post(self, payload, path="/score"):
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}", data=json.dumps(payload).encode(),
            headers={"Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(request) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    def test_health(self):
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/health") as response:
            self.assertEqual(json.loads(response.read())["features"], FEATURES)

    def test_score_endpoint(self):
        status, body = self._post({"kind": "transfer_requested", "features": SUSPICIOUS_TRANSFER, "history": []})
        self.assertEqual(status, 200)
        self.assertTrue(body["flagged"])
        self.assertEqual(body["engine"], "isolation-forest")

    def test_rejects_bad_requests(self):
        self.assertEqual(self._post({"features": {}})[0], 400)
        self.assertEqual(self._post({"kind": "x", "features": [], "history": []})[0], 400)
        self.assertEqual(self._post({}, path="/nope")[0], 404)


if __name__ == "__main__":
    unittest.main()
