function picture(x) {
  return x.media ? { media: x.media, alt: x.alt } : {};
}
function illustration(x, assets = {}) {
  if (!x.media) return "";
  const img = el("img");
  img.alt = x.alt;
  img.loading = "lazy";
  img.src = assets[x.media]
    ? "data:image/png;base64," + assets[x.media]
    : "/api/teacher/media/" + x.media;
  return img;
}
async function base64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let data = "";
  for (let i = 0; i < bytes.length; i += 8192)
    data += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(data);
}
async function resizeUpload(file) {
  if (file.size > 5242880) throw Error("Файл має бути до 5 МіБ.");
  const header = new DataView(await file.slice(0, 12).arrayBuffer());
  if (
    header.byteLength < 12 ||
    !(
      (file.type === "image/png" && header.getUint32(0) === 0x89504e47) ||
      (file.type === "image/jpeg" && header.getUint16(0) === 0xffd8) ||
      (file.type === "image/webp" &&
        header.getUint32(0) === 0x52494646 &&
        header.getUint32(8) === 0x57454250)
    )
  )
    throw Error("Потрібен PNG, JPEG або WebP.");
  const image = await createImageBitmap(file).catch(() => {
    throw Error("Не вдалося прочитати зображення.");
  });
  try {
    const canvas = el("canvas");
    for (
      let scale = Math.min(1, 1600 / Math.max(image.width, image.height));
      ;
      scale *= 0.75
    ) {
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      canvas
        .getContext("2d")
        .drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) =>
        canvas.toBlob(resolve, "image/png"),
      );
      if (!blob) throw Error("Не вдалося обробити зображення.");
      if (blob.size <= 262144) return base64(blob);
    }
  } finally {
    image.close();
  }
}
function imageField(x) {
  const file = field("", "file"),
    alt = field(x.alt),
    preview = el("div");
  file.accept = "image/png,image/jpeg,image/webp";
  alt.maxLength = 500;
  let media = x.media,
    data;
  function render() {
    preview.replaceChildren();
    if (media)
      preview.append(
        label("Опис зображення (обов’язково)", alt),
        illustration({ media, alt: alt.value }, { [media]: data }),
        button("Прибрати зображення", () => {
          media = data = null;
          alt.value = "";
          render();
        }),
      );
  }
  file.onchange = action(async () => {
    const upload = file.files[0];
    if (!upload) return;
    file.disabled = true;
    try {
      const encoded = await resizeUpload(upload);
      const hash = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(encoded),
      );
      media = Array.from(new Uint8Array(hash), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
      data = encoded;
      render();
    } finally {
      file.disabled = false;
      file.value = "";
    }
  });
  render();
  return {
    node: el("div", label("Зображення до 5 МіБ", file), preview),
    read(assets) {
      if (file.disabled) throw Error("Зачекайте на обробку зображення.");
      if (data) assets[media] = data;
      return picture({ media, alt: alt.value });
    },
  };
}
