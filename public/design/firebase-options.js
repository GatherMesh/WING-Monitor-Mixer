import config from "./firebase-public.json" with { type: "json" };
export const firebaseOptions = emulator =>
  emulator
    ? {
        ...config,
        projectId: "demo-gathermesh",
        databaseURL: "https://demo-gathermesh-default-rtdb.firebaseio.com"
      }
    : { ...config };
