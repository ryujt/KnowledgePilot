// A contour map and compass rose drawn at the display's pixel density.
function drawAtlas(canvas) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const scale = Math.min(devicePixelRatio || 1, 2);
  canvas.width = width * scale;
  canvas.height = height * scale;
  ctx.scale(scale, scale);
  const cx = width * 0.63,
    cy = height * 0.54;
  ctx.strokeStyle = "#becfc0";
  ctx.lineWidth = 0.7;
  for (const [x, y, angle, spread] of [
    [width * 0.1, height * 1.36, -0.34, 1.3],
    [width * 1.03, -height * 0.21, 0.5, 1.12],
    [width * 0.03, -height * 0.49, -0.12, 0.9],
  ]) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    for (let r = 12; r < 270; r += 7) {
      ctx.beginPath();
      for (let n = 0; n <= 360; n += 2) {
        const a = (n * Math.PI) / 180;
        const radius =
          r *
          (1 + 0.12 * Math.sin(a * 3 + r * 0.004) + 0.055 * Math.cos(a * 5));
        const px = Math.cos(a) * radius * spread,
          py = Math.sin(a) * radius * 0.65;
        if (!n) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.translate(cx, cy);
  const radius = Math.min(55, height * 0.3, width * 0.16);
  function circle(r, color, dash = []) {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.setLineDash(dash);
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  circle(radius + 11, "#809c89", [2, 4]);
  circle(radius, "#668b78");
  circle(radius - 4, "#a3b9a8");
  for (let i = 0; i < 72; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI) / 36);
    ctx.beginPath();
    ctx.strokeStyle = "#729482";
    ctx.moveTo(0, -radius);
    ctx.lineTo(0, -radius + (i % 6 === 0 ? 7 : 2.5));
    ctx.stroke();
    ctx.restore();
  }
  ctx.font = "10px Georgia";
  ctx.textAlign = "center";
  ctx.fillStyle = "#456d5c";
  ctx.fillText("N", 0, -radius - 16);
  ctx.fillText("S", 0, radius + 22);
  ctx.fillText("W", -radius - 17, 4);
  ctx.fillText("E", radius + 17, 4);
  ctx.rotate(0.49);
  function triangle(points, color) {
    ctx.beginPath();
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }
  for (let i = 0; i < 4; i++) {
    const length = i % 2 ? radius * 0.67 : radius * 1.06;
    triangle(
      [
        [0, -length],
        [-8, 0],
        [0, 0],
      ],
      i === 0 ? "#245640" : "#8da899",
    );
    triangle(
      [
        [0, -length],
        [8, 0],
        [0, 0],
      ],
      i === 0 ? "#102f25" : "#d2dfcf",
    );
    ctx.rotate(Math.PI / 2);
  }
  ctx.beginPath();
  ctx.arc(0, 0, 3, 0, Math.PI * 2);
  ctx.fillStyle = "#fbfaf0";
  ctx.fill();
}
