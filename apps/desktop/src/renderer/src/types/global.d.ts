import type { YgMusicBridgeApi } from '../../../shared/ipc-contract.ts';

declare global {
  interface Window {
    readonly ygMusic: YgMusicBridgeApi;
  }
}
