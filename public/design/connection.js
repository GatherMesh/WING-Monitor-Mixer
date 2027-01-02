// A session opts in to exactly one transport. Each attempt owns its socket,
// timers and callbacks. Only a fresh desk read can restore the live UI.
export function mixerConnection({ open, pending, ready }) {
  let target,
    attempt,
    timer,
    suspended = false,
    delay;

  function cancelAttempt() {
    clearTimeout(timer);
    attempt?.abort();
    attempt = undefined;
  }

  function stop() {
    target = undefined;
    cancelAttempt();
  }

  async function dial() {
    if (!target || suspended || attempt) return;
    clearTimeout(timer);
    const { session, cloud } = target;
    const controller = new AbortController();
    const { signal } = controller;
    attempt = controller;

    function lost() {
      if (signal.aborted) return;
      cancelAttempt();
      pending(cloud, "offline", delay);
      timer = setTimeout(dial, delay);
      delay = Math.min(delay * 2, 15000);
    }

    pending(cloud, target.first ? "connecting" : "retrying");
    target.first = false;
    // Include authentication and native plugin startup in the timeout.
    timer = setTimeout(lost, 15000);
    try {
      const desk = await open(session, cloud, signal, lost);
      if (signal.aborted) {
        desk.close();
        return;
      }
      clearTimeout(timer);
      signal.addEventListener("abort", desk.close, { once: true });
      ready(desk);
      delay = 1000;
    } catch {
      lost();
    }
  }

  return {
    get active() {
      return !!target;
    },
    start(session, cloud) {
      stop();
      target = { session, cloud, first: true };
      delay = 1000;
      return dial();
    },
    stop,
    retry: dial,
    suspend(hidden) {
      if (suspended === hidden) return;
      suspended = hidden;
      if (!target) return;
      if (hidden) {
        cancelAttempt();
        pending(target.cloud, "paused");
      } else {
        return dial();
      }
    }
  };
}
