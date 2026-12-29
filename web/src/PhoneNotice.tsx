/** A phone or tablet, whose browsers have no place for a wallet extension. */
export const onPhone = () => matchMedia("(hover: none) and (pointer: coarse)").matches;

/** Says so before anyone picks a side here that they can't bet on. */
export function PhoneNotice() {
  if (!onPhone()) return null;
  return (
    <p className="phone-notice">
      <strong>Betting needs a computer</strong>
      <span>Bets are signed in the Varial browser extension. Here you can follow every market, and <a href="#video">watch a whole round in a minute</a>.</span>
    </p>
  );
}
