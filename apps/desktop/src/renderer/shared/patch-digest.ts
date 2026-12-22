export function patchDigest(patch: string): string {
  let low = 0x81_1c_9d_c5;
  let high = 0x01_00_01_93;

  for (let index = 0; index < patch.length; index += 1) {
    const code = patch.charCodeAt(index);
    low = Math.imul(low ^ code, 0x01_00_01_93);
    high = Math.imul(high ^ (code + index), 0x85_eb_ca_6b);
  }

  const part = (value: number): string => (value >>> 0).toString(16).padStart(8, "0");

  return `${part(low)}${part(high)}:${patch.length.toString(16)}`;
}
