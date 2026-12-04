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
    case "entry": {
      const p = new URLSearchParams(query);
      const uid = p.get("uid");
      const d = p.get("date");
      const id = p.get("id");
      return uid && d && DATE.test(d) && id
        ? { name: "entry", uid, date: d, id }
        : { name: "peers" };
    }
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
    case "entry": {
      const p = new URLSearchParams();
      p.set("uid", route.uid);
      p.set("date", route.date);
      p.set("id", route.id);
      return `#/entry?${p.toString()}`;
    }
    default:
      return `#/${route.name}`;
  }
}

/**
 * `replace` takes the place of the current page in the history, for a form that
 * is done (a saved or deleted meal): Back then skips it.
 */
export function go(route: Route, { replace = false } = {}): void {
  if (replace) location.replace(href(route));
  else location.hash = href(route);
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(location.hash));
  useEffect(() => {
    const on = () => {
      setRoute(parseRoute(location.hash));
      window.scrollTo({ top: 0 });
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}
