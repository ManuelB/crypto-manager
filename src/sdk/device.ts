const find = (list: [name: string, pattern: RegExp][], text: string): string => list.find(([, pattern]) => pattern.test(text))?.[0] ?? 'other';

/** Coarse on purpose: enough to see where a game has problems, not enough to recognize a person. */
export function device(): { device: string; os: string; browser: string } {
  const { userAgent, maxTouchPoints } = navigator;
  const touch = matchMedia('(pointer: coarse)').matches;
  const tv = /Tizen|Web0S|SMART-TV|SmartTV|AppleTV|GoogleTV/i.test(userAgent);
  // iPads pretend to be a Mac.
  const ipad = /Macintosh/.test(userAgent) && maxTouchPoints > 1;
  return {
    device: tv ? 'tv' : !touch ? 'desktop' : Math.min(screen.width, screen.height) < 600 ? 'phone' : 'tablet',
    os: ipad ? 'iOS' : find([
      ['TV', /Tizen|Web0S/], ['Windows', /Windows/], ['iOS', /iPhone|iPad|iPod/], ['Android', /Android/], ['macOS', /Mac OS X/], ['ChromeOS', /CrOS/], ['Linux', /Linux/],
    ], userAgent),
    browser: find([
      ['Edge', /Edg/], ['Opera', /OPR/], ['Samsung Internet', /SamsungBrowser/], ['Firefox', /Firefox|FxiOS/], ['Chrome', /Chrome|CriOS/], ['Safari', /Safari/],
    ], userAgent),
  };
}

/** "Chrome 159, Android": with the version, because feedback is about problems that need to be reproduced */
export function browserVersion(): string {
  const { browser, os } = device();
  const { userAgent } = navigator;
  const version = /(?:Edg|OPR|SamsungBrowser|Firefox|FxiOS|CriOS)[^/ ]*\/(\d+)/.exec(userAgent) ?? /(?:Chrome|Version)\/(\d+)/.exec(userAgent);
  return `${browser} ${version?.[1] ?? ''}`.trim() + `, ${os}`;
}
