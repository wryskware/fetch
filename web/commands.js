// Agents forget to mark a command as code. In plain text markdown would take signs out of it, and it is run as it is read. So a line that is a
// command is found here. A miss costs little, since plain text keeps its backslashes as well; words taken for a command would look odd.

const PROGRAMS = new Set(`7z adb ansible apt apt-get awk aws az base64 bash bat bluetoothctl brew btrfs bun bunx bwrap cargo cat cd chattr chgrp chmod chown chsh claude cmake cmp code codex compose
convert corgi cp cryptsetup curl cut date dd deno df diff dig dmesg dnf docker dotnet du echo efibootmgr env export fd fetch ffmpeg ffprobe find firewall-cmd fish flatpak gcc gdb gh git go gpg grep gsettings gunzip gzip head
hostnamectl id install ip journalctl jq just kill killall kubectl labd ldconfig limine-update ln localectl loginctl lore ls lsblk lscpu lsmod lspci lsusb make makepkg md5sum mkdir mkinitcpio modinfo modprobe mount mv nano nc
nix nmap nmcli node npm npx ollama openssl pacman parted paru passwd patch pgrep ping pip pip3 pipx pkill playerctl pnpm podman printf ps pytest python python3 rclone readlink realpath reboot resolvectl rg rm rmdir rsync ruby rustup scp
sed seq sh sha256sum shutdown snap sort source ss ssh ssh-add ssh-copy-id ssh-keygen stat su swapoff swapon sysctl systemctl systemd-analyze systemd-run tail tailscale tar tee test timedatectl timeout tmux touch tr tree truncate
ufw umount uname uniq unlink unzip useradd usermod uv uvx vim visudo wc wget which wl-copy wrangler xargs xdg-open yarn yay zip zsh`.split(/\s+/));
/** Those that are words as well. What comes next has to show that the program is meant. */
const WORDS = new Set("cat code convert cut date export find fish go head install just kill make mount node patch reboot sort source tail test touch tree which".split(" "));
/** After these a row of plain names is usual. */
const PACKAGES = new Set("apt apt-get brew bun cargo dnf flatpak nix npm pacman paru pip pip3 pipx pnpm snap uv yarn yay".split(" "));
/** Words of a sentence, which no command has outside its quotes. */
const SENTENCE = /(?:^|\s)(?:a|an|the|is|are|was|were|be|it|its|it's|that|this|these|those|and|or|but|not|now|then|so|because|when|while|with|without|if|you|your|I|we|has|have|had|does|did|do|can|can't|don't|doesn't|will|would|should|must|which|why|how|also|only|still|there|here|in|on|to|by|of|for|from|into|at|as|than|first|last|both|all|sure|again|too|more|some|every|everything|nothing|took|gave|got)(?=[\s,.;:!?]|$)/;
/** "git keeps …", "curl fails …": somebody tells of a program. The others are what programs are asked for. */
const TELLS = /^(?!(?:agents|containers|docs|hooks|images|kubectl|logs|models|nodes|packages|plugins|pods|secrets|services|sessions|settings|skills|stats|tags|tools|volumes|windows|workspaces)$)[a-z]+[a-rtv-z]s$/;
const OPTION = /^--?[a-z\d]/i, PLACE = /^["']?(?:~|\.{1,2})?\/|^~$|^\.{1,2}$|^[\w.-]*\*/, INSIDE = /^[\w.-]+\/\S|^""/, NAME = /^[a-z]{2,}$/i;
/** What else only a command has: a chain, a pipe, a value from another command, an address, a web address, a file to write to, more to come. */
const SIGNS = /https?:\/\/\S|&&|\|\||\s\|\s|\$[({]|\w@\w|(?:^|\s)[\w-]+=\S|<<|\s\d?>>?\s?[\w~./&]|\\\s*$/;

function isCommand(line) {
  const l = line.trim();
  // Whoever writes a backtick knows how to mark code.
  if (!l || l.length > 2000 || l.includes("`")) return false;
  const bare = l.replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, '""'), [, before, first] = /^((?:[A-Za-z_]\w*=\S*\s+|sudo\s+(?:-\w+\s+)*)*)(\S+)/.exec(bare) ?? [];
  if (!first || !(PROGRAMS.has(first) || /^(?:\.{1,2}|~)\/[\w./-]*\w$/.test(first))) return false;
  if (SENTENCE.test(bare) || /\w[.!?:,;]$|[a-z], [a-z]/.test(bare)) return false;
  const rest = bare.slice(before.length + first.length).trim().split(/\s+/).filter(Boolean), sudo = /\bsudo\b/.test(before);
  if (!rest.length) return before !== "" || /\/[\w-]+\.\w+$/.test(first);
  if (sudo ? TELLS.test(rest[0]) : rest.some(w => TELLS.test(w))) return false;
  if (SIGNS.test(l.slice(before.length + first.length)) || (before !== "" && !sudo)) return true;
  // A command names its options and places. Past the first of them, two plain words side by side are mostly a sentence.
  const shown = rest.findIndex(w => OPTION.test(w) || PLACE.test(w) || (!WORDS.has(first) && INSIDE.test(w)));
  if (shown < 0) return sudo && !WORDS.has(first) && rest.length <= 3;
  if (WORDS.has(first) && (shown > 0 || rest.some((w, i) => i > 0 && NAME.test(w) && !OPTION.test(rest[i - 1])))) return false;
  return PACKAGES.has(first) || !rest.some((w, i) => i > shown + 1 && NAME.test(w) && NAME.test(rest[i - 1]));
}

const lineAt = (s, from) => { const end = s.indexOf("\n", from); return s.slice(from, end < 0 ? s.length : end); };
const goesOn = line => /(?:^|[^\\])(?:\\\\)*\\$/.test(line);

/** How much of the text, from its start, is commands: lines that follow each other, what goes on after a backslash, and what is put in up to its closing word (`<<EOF`). 0 when it begins with none. */
function length(src) {
  let at = 0, on = false;
  while (at < src.length) {
    const line = lineAt(src, at), more = on && line.trim() !== "";
    if (!more && !isCommand(line)) break;
    at += line.length + 1;
    on = goesOn(line);
    const word = /<<-?\s*(["']?)(\w+)\1/.exec(line)?.[2];
    if (word) for (let to = at, n = 0; to < src.length && n < 400; n++) { const l = lineAt(src, to); to += l.length + 1; if (l.trim() === word) { at = to; break; } }
  }
  return Math.min(at, src.length);
}

/** For `marked`: commands are taken out whole, before any rule of markdown sees what is in them. */
export const commands = {
  /** Where in a paragraph the first one begins. */
  start(src) {
    for (let at = src.indexOf("\n") + 1; at > 0; at = src.indexOf("\n", at) + 1) {
      const line = lineAt(src, at);
      if (!line.trim()) return -1;
      if (isCommand(line)) return at;
    }
    return -1;
  },
  read(src, tokens) {
    const indent = /^[ \t]*/.exec(src)[0];
    // So far in, it is a box already, unless it goes on from a line of text.
    if (/^(?: {4}| {0,3}\t)/.test(indent) && !["paragraph", "text"].includes(tokens?.at(-1)?.type)) return;
    const n = length(src);
    if (!n) return;
    const raw = src.slice(0, n), lines = raw.replace(/\n$/, "").split("\n").map(l => (l.startsWith(indent) ? l.slice(indent.length) : l));
    // A blank behind a backslash belongs to the command.
    return { type: "command", raw, text: lines.join("\n").replace(/(?<![\\\s])\s+$|(?<=\\\s)\s+$/, "") };
  },
  /** Whether one is among these lines, which a line below them would make a heading. */
  among: text => text.split("\n", 50).some(isCommand),
};
