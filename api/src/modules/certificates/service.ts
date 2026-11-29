import type { Config } from '../../config.ts';
import type { ChainService } from '../../chain/service.ts';
import { logger } from '../../logger.ts';
import { Vehicle } from '../../models/Vehicle.ts';
import { notFound } from '../../lib/errors.ts';
import { renderCertificateSvg, type CertificateData } from './svg.ts';

export interface CertificateService {
  /** Where certificate files live: IPFS (Pinata configured) or served by this API. */
  readonly storage: 'ipfs' | 'api';
  svg(tokenId: number): Promise<string>;
  metadata(tokenId: number, imageUrl?: string): Promise<Record<string, unknown>>;
  /** Build the certificate, store it, and point the NFT's tokenURI at it. */
  issue(tokenId: number): Promise<string | undefined>;
}

const PINATA_API = 'https://api.pinata.cloud/pinning';

export const createCertificateService = (config: Config, chain: ChainService): CertificateService => {
  const storage = config.pinata.jwt ? 'ipfs' : 'api';

  const load = async (tokenId: number): Promise<CertificateData> => {
    const v = await Vehicle.findOne({ tokenId }).lean();
    if (!v) throw notFound('Certificate');
    return {
      tokenId: v.tokenId,
      plate: v.plate,
      make: v.make,
      model: v.model,
      modelYear: v.modelYear,
      engineCC: v.engineCC,
      vehicleClass: v.vehicleClass,
      registeredYear: v.registeredYear,
      registeredAt: v.registeredAt,
      registryAddress: chain.registryAddress ?? '0x',
      verifyUrl: `${config.webOrigin}/verify/${v.plate}`,
    };
  };

  const pinata = async (path: string, body: FormData | string, json: boolean): Promise<string> => {
    const response = await fetch(`${PINATA_API}/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.pinata.jwt}`, ...(json ? { 'Content-Type': 'application/json' } : {}) },
      body,
    });
    if (!response.ok) throw new Error(`Pinata ${path} failed: ${response.status} ${await response.text()}`);
    const result = (await response.json()) as { IpfsHash: string };
    return result.IpfsHash;
  };

  const service: CertificateService = {
    storage,

    svg: async (tokenId) => renderCertificateSvg(await load(tokenId)),

    async metadata(tokenId, imageUrl) {
      const d = await load(tokenId);
      return {
        name: `AutoNova Certificate ${d.plate}`,
        description: `Official AutoNova registration certificate for ${d.make} ${d.model} (${d.modelYear}), plate ${d.plate}. Non-transferable except through the AutoNova ownership-transfer process.`,
        image: imageUrl ?? `${config.publicApiUrl}/api/certificates/${tokenId}/image.svg`,
        external_url: d.verifyUrl,
        attributes: [
          { trait_type: 'Plate', value: d.plate },
          { trait_type: 'Make', value: d.make },
          { trait_type: 'Model', value: d.model },
          { trait_type: 'Model year', value: d.modelYear, display_type: 'number' },
          { trait_type: 'Engine (cc)', value: d.engineCC, display_type: 'number' },
          { trait_type: 'Class', value: d.vehicleClass },
          { trait_type: 'Registered', value: d.registeredYear, display_type: 'number' },
        ],
      };
    },

    async issue(tokenId) {
      let uri: string;
      if (storage === 'ipfs') {
        const svg = await service.svg(tokenId);
        const form = new FormData();
        form.append('file', new Blob([svg], { type: 'image/svg+xml' }), `taxtron-${tokenId}.svg`);
        form.append('pinataMetadata', JSON.stringify({ name: `taxtron-certificate-${tokenId}.svg` }));
        const imageCid = await pinata('pinFileToIPFS', form, false);
        const metadata = await service.metadata(tokenId, `ipfs://${imageCid}`);
        const metadataCid = await pinata(
          'pinJSONToIPFS',
          JSON.stringify({ pinataContent: metadata, pinataMetadata: { name: `taxtron-certificate-${tokenId}.json` } }),
          true,
        );
        uri = `ipfs://${metadataCid}`;
      } else {
        uri = `${config.publicApiUrl}/api/certificates/${tokenId}/metadata.json`;
      }

      if (!chain.canWriteMetadata()) {
        logger.warn({ tokenId }, 'REGISTRAR_PRIVATE_KEY not set; certificate metadata not written on-chain');
        return undefined;
      }
      await chain.setTokenURI(tokenId, uri);
      await Vehicle.updateOne({ tokenId }, { metadataUri: uri });
      logger.info({ tokenId, storage }, 'Certificate issued');
      return uri;
    },
  };
  return service;
};
