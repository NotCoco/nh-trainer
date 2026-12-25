import { bridLab } from "../games/brid";
import { NativeClient } from "./NativeClient";

const EDGEVILLE = new URL("../native/maps/edgeville.bin", import.meta.url).href;

export function BridLab(): JSX.Element {
  return <NativeClient mode={bridLab} mapUrl={EDGEVILLE} label="Brid Lab" />;
}
