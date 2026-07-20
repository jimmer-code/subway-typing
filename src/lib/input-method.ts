import type { InputMethod } from "./types";

export const INPUT_METHODS: readonly InputMethod[] = [
  "quanpin",
  "jyutping",
  "shuangpin",
  "hanzi",
];

export const INPUT_METHOD_LABELS: Record<InputMethod, string> = {
  quanpin: "全拼",
  shuangpin: "双拼",
  hanzi: "汉字",
  jyutping: "粤拼",
};

export function inputMethodIsAvailable(
  city: string | undefined,
  method: InputMethod
): boolean {
  return method !== "jyutping" || city === "hongkong";
}

export function inputMethodsForCity(city: string): InputMethod[] {
  return INPUT_METHODS.filter((method) => inputMethodIsAvailable(city, method));
}

export function normalizeInputMethodForCity(
  city: string | undefined,
  method: InputMethod
): InputMethod {
  return inputMethodIsAvailable(city, method) ? method : "quanpin";
}

export function preferredInputMethodForCitySelection(
  city: string,
  currentMethod: InputMethod
): InputMethod {
  return city === "hongkong"
    ? "jyutping"
    : normalizeInputMethodForCity(city, currentMethod);
}
