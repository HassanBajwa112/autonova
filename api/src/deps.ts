import type { Config } from './config.ts';
import type { ChainService } from './chain/service.ts';
import type { SessionTools } from './auth/session.ts';
import type { CertificateService } from './modules/certificates/service.ts';
import type { ChatService } from './modules/chat/service.ts';
import type { FraudService } from './fraud/service.ts';

/** Everything route modules depend on. Tests build this with fakes. */
export interface AppDeps {
  config: Config;
  chain: ChainService;
  sessions: SessionTools;
  certificates: CertificateService;
  chat: ChatService;
  fraud: FraudService;
}
