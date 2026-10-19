"use client";

import { useEffect } from "react";
import { initMonitoring } from "@/lib/monitoring";

/** Starts the error alerts once the page is in the browser. Draws nothing, and does nothing unless a Sentry key was set at build time. */
export function Monitoring() {
  useEffect(() => { initMonitoring(); }, []);
  return null;
}
