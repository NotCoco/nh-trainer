import { useEffect, useRef, useState } from "react";
import type { ModeDefinition } from "../native/mode";
import { mountClient } from "../native/mount";

interface NativeClientProps {
  /** Called once, when the client goes in. */
  readonly mode: () => ModeDefinition;
  readonly mapUrl: string;
  /** What screen readers call it. */
  readonly label: string;
}

/** The game client on the page. Taking it off the page ends its clock, sound and listeners too. */
export function NativeClient({ mode, mapUrl, label }: NativeClientProps): JSX.Element {
  const host = useRef<HTMLDivElement>(null);
  const [percent, setPercent] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(
    () =>
      mountClient({
        host: host.current!,
        mode: mode(),
        mapUrl,
        label,
        onProgress: (share) => setPercent(Math.floor(share * 100)),
        onReady: () => setStatus("ready"),
        onError(error) {
          console.error(error);
          setStatus("failed");
        }
      }),
    []
  );

  return (
    <div className="nativeClient" ref={host}>
      {status !== "ready" && (
        <div className="nativeLoading" role="status">
          {status === "failed" ? (
            <>
              <p>The game could not load. Check your connection.</p>
              <button type="button" onClick={() => window.location.reload()}>
                Try again
              </button>
            </>
          ) : (
            // The bar the game itself shows while it starts.
            <div className="nativeLoadingBar" style={{ backgroundSize: `${percent}% 100%` }}>
              Loading {label}: {percent}%
            </div>
          )}
        </div>
      )}
    </div>
  );
}
