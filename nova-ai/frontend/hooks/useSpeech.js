"use client";
import { useEffect, useRef, useState } from "react";

// Browser speech-to-text (Web Speech API) with graceful fallback when unsupported.
export function useSpeechInput(onText) {
  const [listening, setListening] = useState(false);
  const [supported, setSupported] = useState(false);
  const rec = useRef(null);
  useEffect(() => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;
    setSupported(true);
    const r = new SR();
    r.continuous = false;
    r.interimResults = false;
    r.lang = navigator.language || "en-US";
    r.onresult = (e) => onText(Array.from(e.results).map((x) => x[0].transcript).join(" "));
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    rec.current = r;
  }, [onText]);
  const toggle = () => {
    if (!rec.current) return;
    if (listening) rec.current.stop();
    else {
      rec.current.start();
      setListening(true);
    }
  };
  return { listening, supported, toggle };
}

export function speak(text) {
  if (typeof window === "undefined" || !window.speechSynthesis) return;
  window.speechSynthesis.cancel();
  const clean = text.replace(/```[\s\S]*?```/g, " code block ").replace(/[#*_`>\[\]]/g, "");
  window.speechSynthesis.speak(new SpeechSynthesisUtterance(clean));
}

export function stopSpeaking() {
  if (typeof window !== "undefined") window.speechSynthesis?.cancel();
}
