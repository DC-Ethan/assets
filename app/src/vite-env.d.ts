/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ServiceWorkerRegistration {
  periodicSync?: {
    register: (tag: string, options: { minInterval: number }) => Promise<void>;
  };
}
