import { defaultClientConditions, defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  // api_host của Open Cloud Server (ODA) lấy từ .env (VITE_ODA_API_HOST) -> proxy /oda-api khi chạy dev
  const env = loadEnv(mode, ".", "VITE_");
  const odaHost = env.VITE_ODA_API_HOST ? env.VITE_ODA_API_HOST.replace(/\/+$/, "") : null;
  const odaProxy = odaHost
    ? {
      "/oda-api": {
        target: odaHost,
        changeOrigin: true,
        rewrite: (p: string) => p.replace(/^\/oda-api/, ""),
      },
    }
    : undefined;

  return {
    plugins: [react()],
    // demo dùng thẳng mã nguồn của package vsfx-viewer (điều kiện "vsfx-source" trong exports) -> không cần build package trước
    resolve: { conditions: ["vsfx-source", ...defaultClientConditions] },
    // COOP/COEP bật crossOriginIsolated -> SharedArrayBuffer: phân tích file lớn song song nhiều worker không phải sao chép luồng 263 MB (không có header thì tự chạy tuần tự)
    server: {
      host: true,
      port: 3002,
      headers: {
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "require-corp",
      },
      proxy: odaProxy,
    },
    preview: {
      headers: {
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "require-corp",
      },
      proxy: odaProxy,
    },
    // worker dùng ES module (import three, các module parser) -> build ra định dạng 'es'
    worker: { format: "es" },
  };
});
