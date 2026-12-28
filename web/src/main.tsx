import "@fontsource-variable/archivo/wdth.css";
import "./fonts/fonts.css";
import { type ComponentType, StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Splash } from "./Splash";
import "./styles.css";

// The first screen needs only React. The app, with the Stellar libraries, arrives behind it.
const app = import("./App");

function Root() {
  const [App, setApp] = useState<ComponentType | null>(null);
  const [error, setError] = useState<unknown>(null);
  // Not Suspense, which holds a new screen back for a moment once a fallback has been shown.
  useEffect(() => { app.then((m) => setApp(() => m.App), setError); }, []);
  if (App) return <App />;
  return <Splash failed={error !== null} />;
}

createRoot(document.getElementById("root")!).render(<StrictMode><Root /></StrictMode>);
