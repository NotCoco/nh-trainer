import { useEffect, useState } from "react";

// The standalone client owns its input listeners, sound and simulation. Leaving
// the mode destroys that document as well as its clock and WebGL context.
export function BridLab(): JSX.Element {
  const [source, setSource] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    async function load(): Promise<void> {
      const response = await fetch(new URL("./edgeville.bin", import.meta.url), { signal: controller.signal });
      if (!response.ok || !response.body) throw new Error("Could not load Edgeville");
      const html = response.body.pipeThrough(new DecompressionStream("gzip"));
      const blob = await new Response(html, { headers: { "Content-Type": "text/html;charset=utf-8" } }).blob();
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setSource(url);
    }
    void load().catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, []);

  if (!source) {
    return (
      <div className="bridLoading" role="status">
        {failed ? "Edgeville could not load. Return to setups and try again." : "Loading Edgeville…"}
      </div>
    );
  }
  return (
    <iframe
      className="bridClient"
      title="Brid Lab in Edgeville"
      src={source}
      onLoad={(event) => event.currentTarget.focus()}
    />
  );
}
