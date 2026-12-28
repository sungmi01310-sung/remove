"use client";

import { Dialog, type DialogProps } from "./dialog";

/** 측면 패널. Dialog와 같은 접근성 동작(포커스 가두기, Esc 닫기)을 공유한다. */
export function Drawer(props: Omit<DialogProps, "variant" | "size">) {
  return <Dialog {...props} variant="drawer" />;
}
