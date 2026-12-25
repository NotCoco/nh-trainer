import { Analytics } from "@vercel/analytics/react";
import { SiteHeader } from "./SiteHeader";
import { Trainer } from "./Trainer";
import "./styles.css";
import "./site.css";

const LOCAL_HOSTS = ["", "localhost", "127.0.0.1", "[::1]"];

export function App(): JSX.Element {
  return (
    <>
      <SiteHeader />
      <main className="siteStage">
        <Trainer />
      </main>
      {LOCAL_HOSTS.includes(window.location.hostname) ? null : <Analytics />}
    </>
  );
}
