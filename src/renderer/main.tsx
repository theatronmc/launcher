import { createRoot } from "react-dom/client";
import "@fontsource-variable/plus-jakarta-sans";
import { App } from "launcher/renderer/app/app.tsx";
import "launcher/renderer/styles/styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("The launcher page has no #root element.");
createRoot(root).render(<App />);
