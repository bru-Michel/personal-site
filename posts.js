// The blog's posts, newest first. The writing is placeholder copy to replace
// with real posts. `photo` names one of the memory images in public/memories,
// and `body` is a list of blocks: {p, note?}, {h}, {code}, {quote},
// {figure, caption?}. Posts without a body get a short draft stand-in.
export const posts = [
  {
    slug: 'halftone-but-it-moves',
    title: 'Halftone, but it moves',
    date: '2026-12-09',
    minutes: 6,
    tags: ['halftone', 'code'],
    photo: 'columns',
    dek: 'A 45° dot screen is a grid that forgot it was a grid. Notes on making one breathe at sixty frames a second.',
    body: [
      {p: 'Print halftone was invented to cheat. A press can only lay down ink or leave paper bare, so a photograph gets broken into dots: big where the picture is dark, small where it is light. Stand back far enough and your eye does the averaging.'},
      {p: 'On a screen there is no press to cheat, which is exactly why I like it. The dots are a decision. They say: this picture was made out of something, and you are allowed to see the something.'},
      {figure: 'crossing', caption: 'A street crossing at 7 px pitch. The darkest dots almost touch; the lightest ones vanish.'},
      {h: 'The grid is the easy part'},
      {p: 'Rotate a square grid by forty-five degrees, sample the photo under every point, and draw a circle whose area matches how dark it is. Area, not radius. If you scale the radius instead, the midtones come out muddy and everything looks a stop too dark.'},
      {code: 'const dark = 1 - luma(u, v)\nconst r = Math.sqrt(dark) * pitch * 0.56\nctx.arc(x, y, r, 0, Math.PI * 2)'},
      {p: 'The square root is the whole trick. It is also the line I deleted and re-added three times before I believed it.'},
      {quote: 'The dots are a decision. They say this picture was made out of something.'},
      {h: 'Making it move without making it shimmer'},
      {p: 'Animate a halftone naively and it crawls: every frame the dots jump between neighbours and the whole image buzzes. The fix is to keep the screen still and let only the sizes change, so the motion reads as light moving across paper rather than paper sliding under light.', note: 'Moving the screen itself is a great effect for exactly one second, then it is seasickness.'},
      {p: 'When something has to cross the image, the dots near it shrink instead of being cut off. No hard edges, ever. A dot that is about to be covered just becomes a smaller dot.'},
    ],
  },
  {
    slug: 'two-people-holding-hands',
    title: 'How few letters it takes to hold hands',
    date: '2026-11-24',
    minutes: 7,
    tags: ['process', 'type'],
    photo: 'reaching',
    dek: 'Thresholds, negative space, and the exact moment a grid of characters stops being text and becomes a gesture.',
  },
  {
    slug: 'a-font-made-of-switches',
    title: 'A typeface made of light switches',
    date: '2026-11-02',
    minutes: 4,
    tags: ['type'],
    photo: 'windows',
    dek: 'Why the name in the corner is set in letters that look like they were soldered onto a breadboard.',
  },
  {
    slug: 'photographs-in-the-sky',
    title: 'The photographs hidden in the sky',
    date: '2026-10-18',
    minutes: 5,
    tags: ['photography'],
    photo: 'falls',
    dek: 'Twelve of my own pictures live behind the runners, squeezed down to four bits a pixel. Here is what survived.',
  },
  {
    slug: 'lowercase-on-purpose',
    title: 'lowercase, on purpose',
    date: '2026-09-27',
    minutes: 3,
    tags: ['type', 'notes'],
    photo: 'mural',
    dek: 'Capital letters ask for attention. I would rather the page ask for patience.',
  },
  {
    slug: 'contact-sheets',
    title: 'What contact sheets taught me about editing',
    date: '2026-08-11',
    minutes: 5,
    tags: ['photography', 'process'],
    photo: 'neon',
    dek: 'Circle one. Cross out the rest. Keep the negatives anyway.',
  },
  {
    slug: 'glitches-that-stop',
    title: 'Glitches that know when to stop',
    date: '2026-07-02',
    minutes: 4,
    tags: ['code', 'motion'],
    photo: 'ceiling',
    dek: 'A wordmark that breaks a little more every second, then forgives itself at fifteen.',
  },
  {
    slug: 'first-sketch-was-dots',
    title: 'The first sketch was only dots',
    date: '2025-12-01',
    minutes: 3,
    tags: ['process'],
    photo: 'towers',
    dek: 'Before there were letters there were circles on graph paper, and most of them were wrong.',
  },
  {
    slug: 'a-year-on-a-grid',
    title: 'A year of drawing on a grid',
    date: '2025-10-16',
    minutes: 8,
    tags: ['notes'],
    photo: 'classroom',
    dek: 'Fifty-two small studies, one rule: every mark has to land on an intersection.',
  },
]

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

export function shortDate(iso) {
  const [, m, d] = iso.split('-').map(Number)
  return `${String(d).padStart(2, '0')} ${MONTHS[m - 1]}`
}

export function year(iso) {
  return iso.slice(0, 4)
}

export function postHref(post) {
  return `#blog/${post.slug}`
}

export function findPost(slug) {
  return posts.find(p => p.slug === slug) || null
}

// Posts without a written body get two neutral paragraphs, so every link opens something.
export function bodyOf(post) {
  return post.body || [
    {p: 'This post is still a draft. The words here are a stand-in so the layout has something to hold; the real notes will replace them.'},
    {figure: post.photo, caption: 'Working photograph, set as a 45° dot screen.'},
    {p: 'Everything on this page is set from the same pieces as the home page: paper, ink, a grid, and a few dots that know when to get out of the way.'},
  ]
}
