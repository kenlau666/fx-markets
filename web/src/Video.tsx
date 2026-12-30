import { musicOn, setMusic } from "./audio";

const file = (name: string) => import.meta.env.BASE_URL + name; // from web/public

/** The film: a minute on what the app does. The end of it says what is real and what isn't. */
export function Video() {
  return (
    <section className="film">
      <h1>The idea in a minute</h1>
      <p>
        <strong>Filmed on the first version.</strong> There, people bet above or below a line they could see from the start. Now they bet up or down, from a price that comes out after betting closes. The rest works the same way.
      </p>
      <video controls playsInline preload="none" poster={file("film.jpg")} src={file("film.mp4")} onPlay={() => { if (musicOn()) setMusic(false); }}>
        <track kind="captions" srcLang="en" label="English" src={file("film.vtt")} />
      </video>
      <p>
        The round in the film is a real one, played on Stellar testnet with test money, with the waiting cut. The house and both players are ours. It doesn't show a bet being approved in the Varial wallet, which the app didn't work with yet.
      </p>
      <a className="button primary" href="#">Go to the markets</a>
    </section>
  );
}
