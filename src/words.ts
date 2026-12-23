//! What an agent reads around the user's words. One place, so the mod, the commands and the sender agree on it.
import type { Phrase } from "./agents/types";
import { cardOf } from "./import/card";

/** The first line's mark, and how an agent answers, in the words of the tools it has. An agent with none answers in its own session, whose last message
 * Fetch reads. */
export const phrase: Phrase = (d, tools) => {
  const whistle = tools === "whistle", card = whistle ? cardOf(d.card) : d.card, id = card || d.message;
  const head = card ? `[${whistle ? "whistle " : ""}card ${card}] ` : tools === "fetch" && d.wants && id ? `[card ${id}] ` : "";
  const pictures = d.pictures.length ? `\n\nPictures from the user:\n${d.pictures.join("\n")}` : "";
  const aside = d.aside ? `\n\n(${d.aside})` : "";
  // The desk wrote who they are from.
  if (d.sender) return `${d.text}${aside}`;
  if (d.auto) return `${d.text}${aside}\n(Automatic, from Fetch: not the user's words.)`;
  const tail = !d.wants
    ? card ? `(Settled, no reply needed.${tools && ` To come back on it: ${whistle ? `whistle reply ${card} "…"` : `reply_on_card ${card}`}`})` : "(From the user, through Fetch.)"
    : !tools || !id || (whistle && !card) ? "(From the user, through Fetch. Answer here: your last message in this session is shown to them.)"
    : `(Reply on the card, not here: ${whistle ? `whistle reply ${card} "…"` : `reply_on_card ${id}`}. If you still need a decision after that, ask it as a new question.)`;
  return `${head}${d.text}${pictures}${aside}\n${tail}`;
};
