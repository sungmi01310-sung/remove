import type { Metadata } from "next";
import {
  EditorialAppScreens,
  EditorialChannel,
  EditorialFaq,
  EditorialFinalCta,
  EditorialFlow,
  EditorialHero,
  EditorialMotions,
  EditorialOneScreen,
  EditorialPrinciples,
  EditorialStatement,
  EditorialTherapistScreens,
} from "@/features/home/editorial/sections";

export const metadata: Metadata = { title: { absolute: "RE:MOVE — 다시 움직이는 일상, AI로 연결하다" } };

export default function HomePage() {
  return (
    <>
      <EditorialHero />
      <EditorialStatement />
      <EditorialOneScreen />
      <EditorialAppScreens />
      <EditorialFlow />
      <EditorialMotions />
      <EditorialChannel />
      <EditorialTherapistScreens />
      <EditorialPrinciples />
      <EditorialFaq />
      <EditorialFinalCta />
    </>
  );
}
