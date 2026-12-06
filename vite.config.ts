import { defaultClientConditions, defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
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
    },
    preview: {
      headers: {
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "require-corp",
      },
    },
    // worker dùng ES module (import three, các module parser) -> build ra định dạng 'es'
    worker: { format: "es" },
});
