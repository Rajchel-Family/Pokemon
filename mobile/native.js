// Loaded only inside the iPhone app, where the pages come from the app itself
(() => {
  const SERVER = "__API_BASE__";

  // The server is somewhere else, so its addresses need the whole thing
  const send = window.fetch.bind(window);
  window.fetch = (input, init) =>
    send(typeof input === "string" && input.startsWith("/api/") ? SERVER + input : input, init);

  // Apple asks that people agree before a photo goes to an outside AI service
  function allowed() {
    if (localStorage.getItem("scanConsent")) return true;
    const yes = confirm("To identify your card, your photo is sent to Anthropic, an AI company. " +
      "ThruThePages doesn't save the photo. Send photos you scan?");
    if (yes) localStorage.setItem("scanConsent", "1");
    return yes;
  }

  // The iPhone's own camera screen. Choosing a photo is left to the web file
  // picker, which is Apple's own and needs no access to the photo library
  async function takePhoto() {
    const { Camera } = window.Capacitor.Plugins;
    try {
      const photo = await Camera.takePhoto({ quality: 85, targetWidth: 1600, targetHeight: 1600, correctOrientation: true });
      runScan(await (await send(photo.webPath)).blob()); // runScan is the web app's scanner
    } catch (e) {
      if (/cancel/i.test(e?.message || "")) return;
      alert("Couldn't use the camera. Check that ThruThePages is allowed to use it in Settings.");
    }
  }

  document.addEventListener("click", (e) => {
    const picker = e.target.closest('label[for="scan-camera"], label[for="scan-library"]');
    if (picker) {
      if (!allowed()) e.preventDefault();
      else if (picker.htmlFor === "scan-camera") {
        e.preventDefault();
        takePhoto();
      }
      return;
    }
    // The privacy policy lives on the website, so open it in the browser
    if (e.target.closest('a[href="/privacy"]')) {
      e.preventDefault();
      window.open(SERVER + "/privacy", "_blank");
    }
  }, true);
})();
