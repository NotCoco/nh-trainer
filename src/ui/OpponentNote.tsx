import { useState } from "react";

/** A small "i" that says what you are fighting, out of the way of the game. */
export function OpponentNote({ program }: { readonly program: boolean }): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <span className="opponentNote" data-open={open} onPointerDown={(event) => event.stopPropagation()}>
      <button type="button" aria-label="Who are you fighting?" aria-expanded={open} onClick={() => setOpen(!open)} onBlur={() => setOpen(false)}>
        i
      </button>
      <span className="opponentNoteText" role="note">
        <strong>{program ? "This opponent is not AI" : "You are fighting a neural network"}</strong>
        {program
          ? "Brid Lab's opponent is a program. It follows written rules, with some chance. It sees your gear and where you stand one tick late, and never your clicks."
          : "The NH stake, DMM and Risk Fight opponents learned by fighting. Only Brid Lab's opponent is a program, not AI."}
      </span>
    </span>
  );
}
