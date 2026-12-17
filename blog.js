// The blog lives inside the home page. "blog" in the file tree grows one more
// level of the tree (years, then posts) while the paper cover (cover.js) hides
// the animation. On wide screens the hovered post develops as a halftone on
// the right. A post opens set like a printer's proof, and the tree shrinks to
// a breadcrumb: blog → post. main.js owns routing, history and the cover.
import {posts, shortDate, year, bodyOf, postHref, findPost} from './posts.js'
import {loadPhoto, developIn, drawHalftone} from './halftone.js'

const PREVIEW = {pitch: 7, edge: 72, ragged: .9}
const LEAD = {pitch: 8, edge: 96, ragged: .9, seed: 3}
const FIGURE = {pitch: 6, edge: 54, ragged: .85, seed: 7}

function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}

const metaLine = post => `${shortDate(post.date)} ${year(post.date)} · ${post.minutes} min · ${post.tags.join(', ')}`

// Just enough highlighting for short snippets: keywords and numbers.
const highlight = src => src
  .replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/\b(const|let|return|function|if|for)\b/g, '<span class="k">$1</span>')
  .replace(/\b(\d+(\.\d+)?)\b/g, '<span class="n">$1</span>')

export function initBlog({list, crumb, preview, article}) {
  const wide = matchMedia('(min-width: 861px)')
  const here = crumb.querySelector('a')

  // --- The list: years, then posts, as one more level of the file tree ---
  let row = 0
  for (const y of new Set(posts.map(p => year(p.date)))) {
    const inYear = posts.filter(p => year(p.date) === y)
    const folder = el('li')
    folder.style.setProperty('--i', row++)
    const label = el('span', 'folder')
    label.append(el('b', null, y), `${inYear.length} ${inYear.length === 1 ? 'post' : 'posts'}`)
    const ul = el('ul')
    ul.setAttribute('aria-label', `Posts from ${y}`)
    for (const post of inYear) {
      const a = el('a', 'entry')
      a.href = postHref(post)
      a.dataset.slug = post.slug
      const leader = el('i', 'leader')
      leader.setAttribute('aria-hidden', 'true')
      a.append(el('span', 't', post.title), leader, el('span', 'm', `${shortDate(post.date)} · ${post.minutes} min`), el('span', 'd', post.dek))
      const li = el('li')
      li.style.setProperty('--i', row++)
      li.append(a)
      ul.append(li)
    }
    folder.append(label, ul)
    list.append(folder)
  }
  const rowFor = slug => [...list.querySelectorAll('a.entry')].find(a => a.dataset.slug === slug) || null

  // --- The preview: one big halftone that develops as you move down the tree ---
  const canvas = preview.querySelector('canvas')
  const [pMeta, pTitle, pDek] = preview.querySelectorAll('.p-meta, .p-title, .p-dek')
  let current = null, token = 0, stopPreview = () => {}, previewPhoto = null, lastSlug = null

  function resetPreview() {
    token++
    stopPreview()
    stopPreview = () => {}
    current = previewPhoto = null
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height)
  }

  async function showPreview(post) {
    if (!post || preview.hidden || !wide.matches || current === post) return
    current = post
    const mine = ++token
    for (const a of list.querySelectorAll('.entry.on')) a.classList.remove('on')
    rowFor(post.slug)?.classList.add('on')
    preview.classList.add('swap')
    const photo = await loadPhoto(post.photo).catch(() => null)
    if (mine !== token) return
    pMeta.textContent = metaLine(post)
    pTitle.textContent = post.title
    pDek.textContent = post.dek
    preview.classList.remove('swap')
    stopPreview()
    previewPhoto = photo
    if (photo) stopPreview = developIn(canvas, photo, {...PREVIEW, seed: posts.indexOf(post)}, 420)
    else canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height)
  }

  const entryPost = e => findPost(e.target.closest?.('a.entry')?.dataset.slug)
  list.addEventListener('pointerover', e => showPreview(entryPost(e)))
  list.addEventListener('focusin', e => showPreview(entryPost(e)))

  // --- A post, set as a proof ---
  let figures = [], io = null, stops = [], postToken = 0

  function clearPost() {
    postToken++
    io?.disconnect()
    io = null
    for (const stop of stops) stop()
    stops = []
    figures = []
    article.replaceChildren()
  }

  function renderPost(post) {
    clearPost()
    const mine = postToken
    const i = posts.indexOf(post)
    const title = el('h1', null, post.title)
    title.id = 'postTitle'
    title.tabIndex = -1
    const lead = el('figure', 'lead wide')
    lead.setAttribute('aria-hidden', 'true')
    lead.append(el('canvas'))
    article.append(el('p', 'meta', metaLine(post)), title, el('p', 'dek', post.dek), lead)
    figures = [{canvas: lead.firstChild, id: post.photo, opts: LEAD, ms: 1300, photo: null}]

    let notes = 0
    for (const block of bodyOf(post)) {
      if (block.p) {
        const p = el('p', 'body', block.p)
        article.append(p)
        if (!block.note) continue
        const n = ++notes
        const ref = el('a', null, String(n))
        ref.href = `#note-${n}`
        ref.id = `ref-${n}`
        ref.setAttribute('aria-label', `Note ${n}`)
        const sup = el('sup')
        sup.append(ref)
        p.append(sup)
        const aside = el('aside', 'note')
        aside.id = `note-${n}`
        aside.tabIndex = -1
        aside.append(el('b', null, String(n)), block.note)
        article.append(aside)
      } else if (block.h) {
        article.append(el('h2', null, block.h))
      } else if (block.code) {
        const pre = el('pre')
        pre.innerHTML = `<code>${highlight(block.code)}</code>`
        article.append(pre)
      } else if (block.quote) {
        article.append(el('blockquote', null, block.quote))
      } else if (block.figure) {
        const figure = el('figure', 'inline')
        const c = el('canvas')
        c.setAttribute('aria-hidden', 'true')
        figure.append(c, el('figcaption', null, block.caption || ''))
        article.append(figure)
        figures.push({canvas: c, id: block.figure, opts: FIGURE, ms: 1100, photo: null})
      }
    }

    // Newer / older, as one more branch of the tree.
    const more = el('nav', 'tree more')
    more.setAttribute('aria-label', 'More posts')
    const ul = el('ul')
    for (const [label, other] of [['newer', posts[i - 1]], ['older', posts[i + 1]]]) {
      if (!other) continue
      const a = el('a')
      a.href = postHref(other)
      a.append(el('span', null, `${label}: ${other.title}`))
      const li = el('li')
      li.append(a)
      ul.append(li)
    }
    more.append(el('span', 'folder', 'more'), ul)
    article.append(more)

    // The lead develops on arrival; the rest develop as they scroll in.
    const develop = f => loadPhoto(f.id).then(photo => {
      if (mine !== postToken) return
      f.photo = photo
      stops.push(developIn(f.canvas, photo, f.opts, f.ms))
    }).catch(() => {})
    develop(figures[0])
    io = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        io.unobserve(entry.target)
        const f = figures.find(f => f.canvas === entry.target)
        if (f) develop(f)
      }
    }, {rootMargin: '0px 0px -12% 0px'})
    for (const f of figures.slice(1)) io.observe(f.canvas)

    here.href = postHref(post)
    here.firstElementChild.textContent = post.title
    return title
  }

  // Footnote links stay inside the post instead of becoming routes.
  article.addEventListener('click', e => {
    const a = e.target.closest?.('a[href^="#note-"], a[href^="#ref-"]')
    if (!a) return
    e.preventDefault()
    const target = document.getElementById(a.getAttribute('href').slice(1))
    if (!target) return
    target.scrollIntoView({block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'})
    target.focus({preventScroll: true})
  })

  addEventListener('resize', () => {
    if (!preview.hidden && wide.matches) {
      if (current && previewPhoto) drawHalftone(canvas, previewPhoto, {...PREVIEW, seed: posts.indexOf(current)})
      else if (!current) showPreview(findPost(lastSlug) || posts[0])
    }
    if (!article.hidden) for (const f of figures) if (f.photo) drawHalftone(f.canvas, f.photo, f.opts)
  })

  let warmed = false
  function warm() {
    if (warmed) return
    warmed = true
    // Defer background fetches until after the cover transition finishes.
    setTimeout(() => {
      const run = () => posts.forEach(p => loadPhoto(p.photo).catch(() => {}))
      if (window.requestIdleCallback) window.requestIdleCallback(run, {timeout: 800})
      else run()
    }, 260)
  }

  return {
    find: findPost,
    rowFor,
    // Show the list; returns the row for `slug` (the post you came back from).
    openList(slug = lastSlug) {
      warm()
      clearPost()
      article.hidden = crumb.hidden = true
      list.hidden = preview.hidden = false
      resetPreview()
      showPreview(findPost(slug) || posts[0])
      return slug ? rowFor(slug) : null
    },
    // Show one post; returns its title so the caller can move focus there.
    openPost(slug) {
      const post = findPost(slug)
      if (!post) return null
      warm()
      lastSlug = post.slug
      resetPreview()
      list.hidden = preview.hidden = true
      crumb.hidden = article.hidden = false
      return renderPost(post)
    },
    close() {
      clearPost()
      resetPreview()
      list.hidden = crumb.hidden = preview.hidden = article.hidden = true
    },
  }
}
