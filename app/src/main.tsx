import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./ui/shell.tsx";
import "./pwa.ts";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("缺少根节点");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
