import { UPDATES } from "./updates";

export function SiteHeader(): JSX.Element {
  return (
    // Keys pressed up here are not for the game below.
    <header className="siteHeader" onKeyDown={(event) => event.stopPropagation()}>
      <h1 className="siteWordmark" aria-label="NH Trainer">
        <span className="siteWordmarkMark" aria-hidden="true">
          NH
        </span>
        <span aria-hidden="true">Trainer</span>
      </h1>
      <p className="siteTagline">OSRS PvP practice in your browser. Free, with nothing to install.</p>
      <nav className="siteLinks" aria-label="NH Trainer">
        <a href="#practice-guide">Practice guide</a>
        <a href="/blog/">Training blog</a>
        <a href="https://github.com/NotCoco/nh-trainer" target="_blank" rel="noreferrer">
          GitHub
        </a>
        <button type="button" {...{ popovertarget: "updates" }}>
          What&apos;s new
        </button>
      </nav>
      <div id="updates" className="siteUpdates" {...{ popover: "auto" }}>
        {UPDATES.map(({ date, changes }) => (
          <section key={date}>
            <h2>{date}</h2>
            <ul>
              {changes.map((change) => (
                <li key={change}>{change}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </header>
  );
}
