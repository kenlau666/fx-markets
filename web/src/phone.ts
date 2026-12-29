/** A phone or tablet, whose browsers have no place for a wallet extension. */
export const onPhone = () => matchMedia("(hover: none) and (pointer: coarse)").matches;
