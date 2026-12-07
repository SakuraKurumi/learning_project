/** Hash routes, so the app works from any folder of GitHub Pages. */
import { useEffect, useState } from "react";

export type Route =
  | { name: "day"; date?: string }
  | { name: "log"; date?: string }
  | { name: "edit"; id: string }
  | { name: "week"; date?: string }
  | { name: "goals" }
  | { name: "coach"; ask?: string }
  | { name: "peers"; uid?: string; date?: string }
  | { name: "entry"; uid: string; date: string; id: string }
  | { name: "sport" }
  | { name: "sportEntry"; uid: string; date: string; id: string }
  | { name: "feed" }
  | { name: "settings" };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function parseRoute(hash: string): Route {
  const [path = "", query = ""] = hash.replace(/^#\/?/, "").split("?");
  const [name, arg] = path.split("/");
  const date = arg && DATE.test(arg) ? arg : undefined;
  switch (name) {
    case "log":
      return date ? { name: "log", date } : { name: "log" };
    case "edit":
      return arg ? { name: "edit", id: arg } : { name: "day" };
    case "week":
      return date ? { name: "week", date } : { name: "week" };
    case "goals":
      return { name: "goals" };
    case "coach": {
      const ask = new URLSearchParams(query).get("ask");
      return ask ? { name: "coach", ask } : { name: "coach" };
    }
    case "peers": {
      const p = new URLSearchParams(query);
      const uid = p.get("uid") || undefined;
      const d = p.get("date");
      if (!uid) return { name: "peers" };
      return uid && d && DATE.test(d)
        ? { name: "peers", uid, date: d }
        : { name: "peers", uid };
    }
    case "entry":
    case "sport-entry": {
      const p = new URLSearchParams(query);
      const uid = p.get("uid");
      const d = p.get("date");
      const id = p.get("id");
      if (!uid || !d || !DATE.test(d) || !id) {
        return name === "sport-entry" ? { name: "sport" } : { name: "peers" };
      }
      return name === "sport-entry"
        ? { name: "sportEntry", uid, date: d, id }
        : { name: "entry", uid, date: d, id };
    }
    case "sport":
      return { name: "sport" };
    case "feed":
      return { name: "feed" };
    case "settings":
      return { name: "settings" };
    default:
      return date ? { name: "day", date } : { name: "day" };
  }
}

export function href(route: Route): string {
  switch (route.name) {
    case "day":
      return route.date ? `#/day/${route.date}` : "#/";
    case "log":
      return route.date ? `#/log/${route.date}` : "#/log";
    case "edit":
      return `#/edit/${route.id}`;
    case "week":
      return route.date ? `#/week/${route.date}` : "#/week";
    case "coach":
      return route.ask ? `#/coach?ask=${encodeURIComponent(route.ask)}` : "#/coach";
    case "peers": {
      const p = new URLSearchParams();
      if (route.uid) p.set("uid", route.uid);
      if (route.date) p.set("date", route.date);
      const q = p.toString();
      return q ? `#/peers?${q}` : "#/peers";
    }
    case "entry":
    case "sportEntry": {
      const p = new URLSearchParams();
      p.set("uid", route.uid);
      p.set("date", route.date);
      p.set("id", route.id);
      const page = route.name === "sportEntry" ? "sport-entry" : "entry";
      return `#/${page}?${p.toString()}`;
    }
    case "sport":
      return "#/sport";
    default:
      return `#/${route.name}`;
  }
}

/* ------------------------------------------------------------------ */
/* 页面历史：应用这次打开以来走过的页面，是浏览器历史里属于本应用的那部分   */
/* ------------------------------------------------------------------ */

/** 走过的页面地址，trail[trailIndex] 是当前页。 */
const trail: string[] = [];
let trailIndex = -1;
/** 离开各页面时滚动到的位置。 */
const scrollOf = new Map<string, number>();
let lastHash: string | null = null;
/** 这次地址变化是不是「返回/前进」造成的（popstate 先于 hashchange 触发）。 */
let traversing = false;
/** 下一次地址变化是替换当前条目，不新增（go(..., { replace: true })）。 */
let replacing = false;

/** 滚动位置最多记这么多页，超了丢最早的。 */
const SCROLL_MEMORY = 100;

/**
 * 走过的页面在浏览器历史里都打上这个标记。popstate 时条目上带着标记 = 前进/后退回到了走过的页面；
 * 没带 = 新打开的页面（这个浏览器里点新链接也会先触发一次 popstate，不能只凭它判断）。
 */
const TRAIL_TAG = "trailTag";

function currentHash(): string {
  return location.hash || "#/";
}

/** 给当前历史条目打标记。个别环境禁止改历史状态，失败也只是不恢复滚动位置，不影响使用。 */
function tagCurrent(): void {
  try {
    if (history.state?.[TRAIL_TAG]) return;
    history.replaceState({ ...history.state, [TRAIL_TAG]: true }, "");
  } catch {
    // 打不上标记就按新页面处理
  }
}

/** 记为新一页：当前页之后的分支作废。 */
function enter(hash: string): void {
  trail.splice(trailIndex + 1);
  trail.push(hash);
  trailIndex = trail.length - 1;
}

/** 往回找走过的这个页面：先按完整地址，再按同一页面（页面内可能改过 ? 参数）。 */
function findInTrail(hash: string): number {
  const exact = trail.lastIndexOf(hash);
  if (exact >= 0) return exact;
  const page = hash.split("?")[0] ?? hash;
  for (let i = trail.length - 1; i >= 0; i--) {
    if ((trail[i] ?? "").split("?")[0] === page) return i;
  }
  return -1;
}

/** 回到列表页时滚回离开前的位置；图片加载后页面才变高，位置没到位就再试几帧。 */
function restoreScroll(top: number): void {
  let frames = 0;
  let stopped = false;
  const stop = () => {
    stopped = true;
  };
  const step = () => {
    if (stopped) return;
    window.scrollTo({ top });
    if (++frames >= 12 || Math.abs(window.scrollY - top) <= 2) {
      cleanup();
      return;
    }
    requestAnimationFrame(step);
  };
  const cleanup = () => {
    // 用户自己开始滑动就不再抢位置
    for (const type of ["touchstart", "wheel", "keydown"]) {
      window.removeEventListener(type, stop);
    }
  };
  for (const type of ["touchstart", "wheel", "keydown"]) {
    window.addEventListener(type, stop, { passive: true });
  }
  requestAnimationFrame(step);
}

/** 再往回退一步还在本应用里：是的话返回键可以直接 history.back()。 */
export function canGoBackInApp(): boolean {
  return trailIndex > 0;
}

/**
 * `replace` takes the place of the current page in the history, for a form that
 * is done (a saved or deleted meal): Back then skips it.
 */
export function go(route: Route, { replace = false } = {}): void {
  const url = href(route);
  if (replace) {
    // 地址没变时 location.replace 不会触发 hashchange，不必走一遍
    if (location.hash === url) return;
    replacing = true;
    location.replace(url);
  } else {
    location.hash = url;
  }
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(location.hash));
  useEffect(() => {
    // 首次挂载：把打开时的页面作为起点
    if (trailIndex < 0) enter(currentHash());
    lastHash = currentHash();
    tagCurrent();

    // 随时记下当前页滚到了哪：离开前不用再猜
    const onScroll = () => {
      if (lastHash === null) return;
      if (scrollOf.size >= SCROLL_MEMORY && !scrollOf.has(lastHash)) {
        scrollOf.delete(scrollOf.keys().next().value as string);
      }
      scrollOf.set(lastHash, window.scrollY);
    };
    const onPopState = (e: PopStateEvent) => {
      // 带标记才是前进/后退回到走过的页面；同一地址内的历史层（如大图灯箱）不算换页
      if (e.state?.[TRAIL_TAG] && currentHash() !== lastHash) traversing = true;
    };
    const onHashChange = () => {
      const hash = currentHash();
      const byHistory = traversing;
      traversing = false;
      if (byHistory) {
        const i = findInTrail(hash);
        if (i >= 0) {
          trail[i] = hash;
          trailIndex = i;
        } else {
          // 没记过的页面（比如中途刷新过）：它就在刚才那页的前一位
          trail.splice(trailIndex, 0, hash);
          trailIndex = Math.max(0, trailIndex - 1);
        }
      } else {
        const swap = replacing;
        replacing = false;
        if (swap && trailIndex >= 0) trail[trailIndex] = hash;
        else enter(hash);
      }
      lastHash = hash;
      tagCurrent();
      setRoute(parseRoute(location.hash));
      if (byHistory) restoreScroll(scrollOf.get(hash) ?? 0);
      else window.scrollTo({ top: 0 });
    };
    window.addEventListener("popstate", onPopState);
    window.addEventListener("hashchange", onHashChange);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("hashchange", onHashChange);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);
  return route;
}
