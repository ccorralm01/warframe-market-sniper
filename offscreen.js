chrome.runtime.onMessage.addListener((message) => {
  if (message?.target !== "offscreen") return;

  if (message.type === "PLAY_SOUND") {
    playSound(String(message.sound || "")).catch(error => {
      console.warn("WFMarket Sniper: no se pudo reproducir el sonido", error);
    });
    return;
  }

  if (message.type === "COPY_TEXT") {
    copyText(String(message.text || ""));
  }
});

async function playSound(sound) {
  if (sound && /^data:audio\/[a-z0-9.+-]+;base64,/i.test(sound)) {
    try {
      const audio = new Audio(sound);
      audio.volume = 0.7;
      await audio.play();
      return;
    } catch (error) {
      console.warn("WFMarket Sniper: sonido propio no válido, se usa el pitido", error);
    }
  }
  playBeep();
}

function playBeep() {
  // Tono breve sintetizado; no necesita descargar ningún archivo de audio.
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  const ctx = new AudioContextClass();
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(880, ctx.currentTime);
  oscillator.frequency.setValueAtTime(660, ctx.currentTime + 0.13);
  gain.gain.setValueAtTime(0.0001, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.32);
  oscillator.connect(gain);
  gain.connect(ctx.destination);
  oscillator.start();
  oscillator.stop(ctx.currentTime + 0.34);
  oscillator.onended = () => ctx.close();
}

async function copyText(text) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch (_) {
    // Si el documento no tiene foco, se usa el método clásico.
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.style.position = "fixed";
  area.style.top = "-1000px";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.focus();
  area.select();
  try {
    document.execCommand("copy");
  } catch (_) {
    // Sin acceso al portapapeles: no se puede hacer más desde aquí.
  }
  area.remove();
}
