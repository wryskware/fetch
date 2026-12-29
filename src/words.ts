//! What an agent reads around the user's words. One place, so the mod, the commands and the sender agree on it.
import type { Phrase } from "./agents/types";
import { cardOf } from "./import/card";

/** Beside the first words of a direct talk, and beside the first other words after it. */
export const TALK_BEGAN = `From Fetch, not the user's words: the user talks to you directly now, in Fetch. What you write in this session they read there while you write it. So answer here in plain words and short, as in any conversation, and ask here as well, not on a card. Cards are for what they should still find later. What needs their own hand, such as a permission prompt, comes up in this session's own tab as before.`;
export const TALK_OVER = `From Fetch, not the user's words: the user left the direct talk. They no longer read what you write in this session while you write it, so what they should know or decide goes on a card again.`;

/** The first line's mark, and how an agent answers, in the words of the tools it has. An agent with none answers in its own session, whose last message
 * Fetch reads. */
export const phrase: Phrase = (d, tools, talk) => {
  const whistle = tools === "whistle", card = whistle ? cardOf(d.card) : d.card, id = card || d.message;
  const head = card ? `[${whistle ? "whistle " : ""}card ${card}] ` : tools === "fetch" && d.wants && id ? `[card ${id}] ` : "";
  const pictures = d.pictures.length ? `\n\nPictures from the user:\n${d.pictures.join("\n")}` : "";
  const beside = [d.aside, talk?.note].filter(Boolean).join("\n"), aside = beside ? `\n\n(${beside})` : "";
  if (talk?.direct) return `${d.text}${pictures}${aside}\n(From the user, word for word, through Fetch. They talk to you directly now: answer here in plain words, not on a card. Your last message in this session is shown to them in full.)`;
  // The desk wrote who they are from.
  if (d.sender) return `${d.text}${aside}`;
  if (d.auto) return `${d.text}${aside}\n(Automatic, from Fetch: not the user's words.)`;
  const tail = !d.wants
    ? card ? `(Settled, no reply needed.${tools && ` To come back on it: ${whistle ? `whistle reply ${card} "…"` : `reply_on_card ${card}`}`})` : "(From the user, through Fetch.)"
    : !tools || !id || (whistle && !card) ? "(From the user, through Fetch. Answer here: your last message in this session is shown to them.)"
    : `(Reply on the card, not here: ${whistle ? `whistle reply ${card} "…"` : `reply_on_card ${id}`}. If you still need a decision after that, ask it as a new question.)`;
  return `${head}${d.text}${pictures}${aside}\n${tail}`;
};
