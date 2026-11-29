export interface CertificateData {
  tokenId: number;
  plate: string;
  make: string;
  model: string;
  modelYear: number;
  engineCC: number;
  vehicleClass: string;
  registeredYear: number;
  registeredAt: Date;
  registryAddress: string;
  verifyUrl: string;
}

const escapeXml = (value: string | number) =>
  String(value).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!);

/**
 * The certificate image. It deliberately shows no owner name or CNIC: NFT images are public
 * forever, and ownership is proven by the wallet holding the token.
 */
export const renderCertificateSvg = (d: CertificateData): string => {
  const e = escapeXml;
  const issued = d.registeredAt.toISOString().slice(0, 10);
  const contract = `${d.registryAddress.slice(0, 10)}…${d.registryAddress.slice(-8)}`;
  const row = (y: number, label: string, value: string | number) => `
    <text x="88" y="${y}" class="t label">${e(label)}</text>
    <text x="88" y="${y + 32}" class="t value">${e(value)}</text>`;
  const rowRight = (y: number, label: string, value: string | number) => `
    <text x="420" y="${y}" class="t label">${e(label)}</text>
    <text x="420" y="${y + 32}" class="t value">${e(value)}</text>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 1000" width="800" height="1000" role="img" aria-label="AutoNova vehicle registration certificate for ${e(d.plate)}">
  <style>
    .t { font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; fill: #142019; }
    .muted { fill: #5f6c67; }
    .brand { font: 600 26px system-ui, -apple-system, 'Segoe UI', sans-serif; fill: #1f4d43; letter-spacing: -0.3px; }
    .title { font-size: 18px; }
    .label { font-size: 16px; fill: #5f6c67; }
    .value { font-size: 26px; font-weight: 600; }
    .plate { font: 800 76px ui-monospace, SFMono-Regular, Menlo, monospace; fill: #12211a; letter-spacing: 8px; }
    .small { font-size: 15px; fill: #5f6c67; }
    .mono { font: 500 15px ui-monospace, SFMono-Regular, Menlo, monospace; fill: #5f6c67; }
  </style>
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#e3ece9" />
      <stop offset="1" stop-color="#ece7de" />
    </linearGradient>
  </defs>
  <rect width="800" height="1000" fill="url(#bg)" />
  <rect x="40" y="40" width="720" height="920" rx="32" fill="#ffffff" fill-opacity="0.82" stroke="#ffffff" />

  <text x="88" y="118" class="brand">AutoNova</text>
  <text x="88" y="150" class="t title muted">Vehicle registration certificate</text>
  <text x="712" y="118" class="t small" text-anchor="end">No. ${e(d.tokenId)}</text>
  <text x="712" y="150" class="t small" text-anchor="end">Issued ${e(issued)}</text>

  <rect x="88" y="214" width="624" height="150" rx="18" fill="#fbfaf3" stroke="#12211a" stroke-width="5" />
  <text x="400" y="314" class="plate" text-anchor="middle">${e(d.plate)}</text>

  ${row(450, 'Make', d.make)}
  ${rowRight(450, 'Model', d.model)}
  ${row(540, 'Model year', d.modelYear)}
  ${rowRight(540, 'Engine', `${d.engineCC.toLocaleString('en-US')} cc`)}
  ${row(630, 'Class', d.vehicleClass)}
  ${rowRight(630, 'Registered', d.registeredYear)}

  <line x1="88" y1="720" x2="712" y2="720" stroke="#142019" stroke-opacity="0.1" stroke-width="2" />
  <text x="88" y="780" class="t label">Verified on the blockchain</text>
  <text x="88" y="808" class="mono">${e(contract)}</text>
  <text x="88" y="860" class="t label">Check this certificate</text>
  <text x="88" y="888" class="mono">${e(d.verifyUrl)}</text>
  <text x="88" y="930" class="t small">Ownership is proven by the wallet that holds this token.</text>
</svg>`;
};
