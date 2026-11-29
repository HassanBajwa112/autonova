// The Vercel deployment hosts only the web app. The AutoNova API, database and blockchain run
// elsewhere (see docs/DEPLOY.md), so every /api request answers with a clear, well-formed 503.
export default function handler(_req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(503).json({
    error: {
      code: 'backend_not_connected',
      message: 'This demo is not connected to an AutoNova backend, so signing in and payments are switched off.',
    },
  });
}
