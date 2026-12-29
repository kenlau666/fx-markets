import { musicOn, setMusic } from "./audio";

const file = (name: string) => import.meta.env.BASE_URL + name; // from web/public

/** The film: a minute on what the app does. The end of it says what is real and what isn't. */
export function Video() {
  return (
    <section className="film">
      <h1>The idea in a minute</h1>
      <video controls playsInline preload="none" poster={file("film.jpg")} src={file("film.mp4")} onPlay={() => { if (musicOn()) setMusic(false); }}>
        <track kind="captions" srcLang="en" label="English" src={file("film.vtt")} />
      </video>
      <p>
        The round in the film is a real one, played on Stellar testnet with test money, with the waiting cut. The house and both players are ours. It was filmed before betting moved to your own wallet: now you also approve each bet in Varial, and winnings go to that wallet.
      </p>
      <a className="button primary" href="#">Go to the markets</a>
    </section>
  );
}
