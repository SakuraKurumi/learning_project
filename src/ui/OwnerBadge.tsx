/** 群主标识：只有这个 uid 显示「群主」小徽章（硬编码，以后换群主改这一个值）。 */
export const OWNER_UID = "2128073526988349441";

export function isOwner(uid: string | undefined | null): boolean {
  return uid === OWNER_UID;
}

/** 昵称旁的小徽章。 */
export function OwnerBadge() {
  return (
    <span className="inline-flex shrink-0 items-center rounded-full bg-amber-100 px-1.5 py-px text-[10px] font-bold text-amber-700 dark:bg-amber-400/15 dark:text-amber-300">
      群主
    </span>
  );
}
