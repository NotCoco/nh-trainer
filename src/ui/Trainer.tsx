import { useEffect, useState } from "react";
import type { Choice } from "../games/nh/fightWindow";
import { BridLab } from "./BridLab";
import { ClientWindow } from "./ClientWindow";
import { NhTrainer } from "./NhTrainer";
import { OpponentNote } from "./OpponentNote";

/** Links that open a fight, on this page and from elsewhere. */
const FIGHT_LINKS: Record<string, Choice> = { "#nh-stake": "nh-stake", "#dmm": "dmm", "#risk-fight": "webweaver", "#brid-lab": "brid" };

/** The game in its window: the three fights against neural networks on one client, and Brid Lab on another. */
export function Trainer(): JSX.Element {
  const [visit, setVisit] = useState<{ readonly fight?: Choice; readonly count: number }>(() => ({
    fight: FIGHT_LINKS[window.location.hash],
    count: 0
  }));
  const open = (fight?: Choice): void => setVisit(({ count }) => ({ fight, count: count + 1 }));
  const { fight, count } = visit;
  const brid = fight === "brid";

  useEffect(() => {
    const follow = (): void => {
      const linked = FIGHT_LINKS[window.location.hash];
      if (!linked) {
        return;
      }
      // Back to the plain address, or the same link would not work twice.
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      window.scrollTo({ top: 0, behavior: "smooth" });
      open(linked);
    };
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);

  return (
    <ClientWindow
      title={
        <>
          <span>{brid ? "NH Trainer · Brid Lab" : "NH Trainer"}</span>
          <OpponentNote program={brid} />
          {brid && (
            <button type="button" className="clientWindowButton" onPointerDown={(event) => event.stopPropagation()} onClick={() => open()}>
              Choose another fight
            </button>
          )}
        </>
      }
    >
      {brid ? <BridLab /> : <NhTrainer key={count} fight={fight} onBridLab={() => open("brid")} />}
    </ClientWindow>
  );
}
