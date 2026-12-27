const HEAD_BYTES = 8 * 1024;
const TAIL_BYTES = 24 * 1024;

/** Cuts output to its first 8 KB and last 24 KB, at line ends, as supervisor.Clip does. */
export function clip(output: Buffer, headBytes = HEAD_BYTES, tailBytes = TAIL_BYTES): string {
  if (output.length <= headBytes + tailBytes) return output.toString("utf8");
  let head = output.subarray(0, headBytes);
  let tail = output.subarray(output.length - tailBytes);
  const headEnd = head.lastIndexOf("\n");
  if (headEnd >= 0) head = head.subarray(0, headEnd);
  const tailStart = output[output.length - tailBytes - 1] === 10 ? -1 : tail.indexOf("\n");
  if (tailStart >= 0 && tailStart < tail.length - 1) tail = tail.subarray(tailStart + 1);
  const cut = output.length - head.length - tail.length;
  return `${head.toString("utf8")}\n[… ${cut} bytes cut …]\n${tail.toString("utf8")}`;
}
