import type { GriphookAPI } from './griphook';

declare global {
  interface Window {
    griphook?: GriphookAPI;
  }
}

export {};
