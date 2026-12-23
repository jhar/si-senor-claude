// Reads Spanish aloud with the computer's own voices, and links to pronunciation sites.

/** Prefers Mexican Spanish: Paulina on a Mac, then Mónica, then any Latin American voice. */
function pickVoice() {
  const voices = speechSynthesis.getVoices().filter((v) => /^es/i.test(v.lang));
  return (
    voices.find((v) => /paulina/i.test(v.name)) ||
    voices.find((v) => /m[oó]nica/i.test(v.name)) ||
    voices.find((v) => /MX|US|419/i.test(v.lang)) ||
    voices[0]
  );
}

export function speak(text) {
  const utterance = new SpeechSynthesisUtterance(text);
  const voice = pickVoice();
  if (voice) utterance.voice = voice;
  utterance.lang = voice?.lang || 'es-MX';
  utterance.rate = 0.9;
  speechSynthesis.cancel();
  speechSynthesis.speak(utterance);
}

/** Single words go to pronunciation pages. Phrases only have a translation page. */
export function pronunciationLinks(phrase) {
  const word = phrase.trim().toLowerCase();
  const url = encodeURIComponent(word);
  if (/\s/.test(word)) return [{ name: phrase, href: `https://www.spanishdict.com/translate/${url}` }];
  return [
    { name: phrase, href: `https://www.spanishdict.com/pronunciation/${url}` },
    { name: 'Forvo', href: `https://forvo.com/word/${url}/#es` },
  ];
}

speechSynthesis.getVoices(); // some browsers only start loading voices when first asked
