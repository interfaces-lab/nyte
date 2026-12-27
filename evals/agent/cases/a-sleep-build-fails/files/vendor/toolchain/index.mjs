import{setTimeout as w}from"node:timers/promises";const t={E:1,A:4,Se:55,C:29,St:1,P:20,Si:8,R:2};export async function runStep(n){const s=t[n[0]]??t[n.slice(0,2)];await w(s*1e3);return s}
