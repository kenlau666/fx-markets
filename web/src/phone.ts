/** A phone or tablet, whose browsers have no place for a wallet extension. */
export const onPhone = () => matchMedia("(hover: none) and (pointer: coarse)").matches;

/** The button at the top while there is no account. On a phone it leads to a test account. */
export const startLabel = () => (onPhone() ? "Start betting" : "Connect wallet");
