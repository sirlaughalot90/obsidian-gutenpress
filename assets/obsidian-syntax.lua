--[==[
obsidian-syntax.lua  ·  GutenPress
=====================================
Translates Obsidian syntax into constructs pandoc understands. This file lives in the
plugin folder on purpose: you can read it, change it, or switch rules off below.
GutenPress never overwrites your edits; an unedited copy from an earlier version is
updated automatically. (To restore the original: delete the file and reload the plugin.)

Expects the input format  markdown+wikilinks_title_after_pipe+mark-pandoc_title_block.
(Without -pandoc_title_block, a %%comment%% in the very first line becomes the title.)

What happens, in this order:
  1. comments   %%comment%% (inline, in bold text or footnotes, and across several
                paragraphs) is removed before citeproc and pandoc-crossref see the text.
  2. blockids   ^block-id at the end of a paragraph or list item is removed.
  3. callouts   > [!note] Title  ->  block quote with a bold title.
  4. embeds     ![[image.png|300]]  ->  image with the resolved path (width 300px).
                Paths come from the metadata field 'gutenpress-embeds', which the plugin
                fills using Obsidian's own link resolution. Embedded notes/PDFs are NOT
                transcluded but replaced by a visible placeholder. The path of ordinary
                images ![](image.png) is resolved the same way.
  5. wikilinks  [[Note|Alias]]  ->  just the display text (no link to nowhere).

Every change is reported in the GutenPress log (stderr, prefix [obsidian-syntax]).
]==]

local RULES = {
  comments = true,
  blockids = true,
  callouts = true,
  embeds = true,
  wikilinks = true,
}

local IMAGE_EXT = { png = true, jpg = true, jpeg = true, gif = true, svg = true, webp = true, bmp = true, tif = true, tiff = true }

local stringify = pandoc.utils.stringify
local counts = {}

local function count(key)
  counts[key] = (counts[key] or 0) + 1
end

local function warn(msg)
  io.stderr:write("[obsidian-syntax] " .. msg .. "\n")
end

-- pandoc 3.6.3 and later mark wikilinks with a class, earlier versions with a title.
local function is_wikilink(el)
  return el.classes:includes("wikilink") or el.title == "wikilink"
end

local function is_blank(inlines)
  for _, el in ipairs(inlines) do
    if el.t ~= "Space" and el.t ~= "SoftBreak" and el.t ~= "LineBreak" then
      return false
    end
  end
  return true
end

-- Collapse duplicate and trailing whitespace left behind after removals.
local function tidy(inlines)
  local out = pandoc.List()
  for _, el in ipairs(inlines) do
    local ws = el.t == "Space" or el.t == "SoftBreak"
    local prev = out[#out]
    local prev_ws = prev and (prev.t == "Space" or prev.t == "SoftBreak")
    if not (ws and (prev == nil or prev_ws)) then
      out:insert(el)
    end
  end
  while #out > 0 and (out[#out].t == "Space" or out[#out].t == "SoftBreak") do
    out:remove(#out)
  end
  return out
end

---------------------------------------------------------------------------
-- 1. Comments
---------------------------------------------------------------------------
-- 'state.inside' says whether the current position is inside a comment.
local strip_comments_in_blocks

-- Formatting that contains text of its own: a comment may start or end inside it.
local INLINE_CONTAINER = {
  Emph = true, Strong = true, Underline = true, Strikeout = true, Superscript = true,
  Subscript = true, SmallCaps = true, Quoted = true, Span = true, Link = true,
}

local function strip_comment_inlines(inlines, state)
  local out = pandoc.List()
  for _, el in ipairs(inlines) do
    if el.t == "Str" and el.text:find("%%", 1, true) then
      local s, pos = el.text, 1
      while true do
        local i = s:find("%%", pos, true)
        local piece = i and s:sub(pos, i - 1) or s:sub(pos)
        if not state.inside and piece ~= "" then
          out:insert(pandoc.Str(piece))
        end
        if not i then break end
        if not state.inside then count("comments") end
        state.inside = not state.inside
        pos = i + 2
      end
    elseif INLINE_CONTAINER[el.t] and #el.content > 0 then
      el.content = strip_comment_inlines(el.content, state)
      if #el.content > 0 then out:insert(el) end
    elseif not state.inside then
      if el.t == "Note" then el.content = strip_comments_in_blocks(el.content) end
      out:insert(el)
    end
  end
  return tidy(out)
end

-- Lists, quotes and divs: their blocks are handled like the document, so a comment may
-- span several paragraphs there too. Each list item and each quote is its own scope, unless
-- a comment is already open: then it may end in here (pandoc reads a closing %% directly
-- below a list as part of the last item).
local function strip_comments_nested(b, state)
  local function scope() return state.inside and state or nil end
  if b.t == "BlockQuote" or b.t == "Div" then
    b.content = strip_comments_in_blocks(b.content, scope())
    return #b.content > 0 and b or nil
  elseif b.t == "BulletList" or b.t == "OrderedList" then
    local items = pandoc.List()
    for _, item in ipairs(b.content) do
      local was_inside = state.inside
      local kept = strip_comments_in_blocks(item, scope())
      if #kept > 0 or not was_inside then items:insert(kept) end
    end
    b.content = items
    return #items > 0 and b or nil
  elseif state.inside then
    return nil -- lies entirely inside the comment
  end
  -- Other containers (tables, definition lists, figures): comments within one paragraph.
  local function local_strip(p)
    p.content = strip_comment_inlines(p.content, { inside = false })
    return p
  end
  return b:walk({ Para = local_strip, Plain = local_strip })
end

-- Without 'shared' the blocks are a scope of their own.
strip_comments_in_blocks = function(blocks, shared)
  local state = shared or { inside = false }
  local out = pandoc.List()
  for _, b in ipairs(blocks) do
    if b.t == "Para" or b.t == "Plain" or b.t == "Header" then
      local was_empty = not state.inside and is_blank(b.content)
      b.content = strip_comment_inlines(b.content, state)
      if was_empty or not is_blank(b.content) then out:insert(b) end
    else
      local kept = strip_comments_nested(b, state)
      if kept then out:insert(kept) end
    end
  end
  if state.inside and not shared then
    warn("Unclosed %% comment: everything after the last %% was removed. Please check!")
  end
  return out
end

---------------------------------------------------------------------------
-- 2. Block IDs
---------------------------------------------------------------------------
local function strip_blockid(p)
  local last = p.content[#p.content]
  if last and last.t == "Str" and last.text:match("^%^[%w%-]+$") then
    p.content:remove(#p.content)
    p.content = tidy(p.content)
    count("blockids")
    -- An ID on a line of its own (after a table or list) leaves nothing behind.
    if #p.content == 0 then return {} end
    return p
  end
end

local blockid_filter = { Para = strip_blockid, Plain = strip_blockid }

---------------------------------------------------------------------------
-- 3. Callouts
---------------------------------------------------------------------------
local callout_filter = {
  BlockQuote = function(bq)
    local first = bq.content[1]
    if not first or first.t ~= "Para" then return nil end
    local marker = first.content[1]
    if not marker or marker.t ~= "Str" then return nil end
    local kind = marker.text:match("^%[!([^%]|]+)[^%]]*%][%+%-]?$") -- [!note], [!note]-, [!note|wide]
    if not kind then return nil end

    -- Title = rest of the first line, body = everything after the first line break.
    local title, body = pandoc.List(), pandoc.List()
    local in_title = true
    for i = 2, #first.content do
      local el = first.content[i]
      if in_title and (el.t == "SoftBreak" or el.t == "LineBreak") then
        in_title = false
      elseif in_title then
        title:insert(el)
      else
        body:insert(el)
      end
    end
    title = tidy(title)
    if #title == 0 then
      title = pandoc.List({ pandoc.Str(kind:sub(1, 1):upper() .. kind:sub(2)) })
    end

    local blocks = pandoc.List({ pandoc.Para({ pandoc.Strong(title) }) })
    if #body > 0 then blocks:insert(pandoc.Para(tidy(body))) end
    for i = 2, #bq.content do blocks:insert(bq.content[i]) end
    count("callouts")
    return pandoc.BlockQuote(blocks)
  end,
}

---------------------------------------------------------------------------
-- 4. Embeds
---------------------------------------------------------------------------
local embeds = {}

local function load_embeds(meta)
  local m = meta["gutenpress-embeds"]
  if m then
    for k, v in pairs(m) do
      embeds[k] = stringify(v)
    end
    meta["gutenpress-embeds"] = nil
  end
  return meta
end

-- "Caption|300" -> caption "Caption", width "300px"
local function parse_alias(alias, target)
  local caption, width = {}, nil
  for part in (alias .. "|"):gmatch("([^|]*)|") do
    local w = part:match("^%s*(%d+)%s*x%s*%d+%s*$")
    local single = part:match("^%s*(%d+)%s*$")
    if w then
      width = w .. "px"
    elseif single then
      width = single .. "px"
    elseif part ~= "" and part ~= target then
      table.insert(caption, part)
    end
  end
  return table.concat(caption, " | "), width
end

local function resolve(target)
  local name = target:gsub("#.*$", "")
  return embeds[target] or embeds[name], name
end

local function embed_placeholder(target)
  count("embeds-skipped")
  warn("Embed not exported (not an image file): " .. target)
  return pandoc.Emph({ pandoc.Str("[Embed not exported: " .. target .. "]") })
end

local function convert_embed_image(img)
  -- In a table the pipe is written as \|, and pandoc leaves the backslash in the target.
  local target = img.src:gsub("\\$", "")
  local alias = stringify(img.caption)
  local caption, width = parse_alias(alias, target)
  local abs, name = resolve(target)
  local ext = (name:match("%.([%w]+)$") or ""):lower()
  if not IMAGE_EXT[ext] then
    return embed_placeholder(target), nil
  end
  if not abs then
    warn("Embed not resolved, pandoc will look for it itself: " .. target)
    abs = name
  end
  img.src = abs
  img.classes = img.classes:filter(function(c) return c ~= "wikilink" end)
  if img.title == "wikilink" then img.title = "" end
  img.caption = caption ~= "" and pandoc.List({ pandoc.Str(caption) }) or pandoc.List()
  if width then img.attributes.width = width end
  count("embeds")
  return img, caption
end

-- Two separate passes: within one walk pandoc visits inlines before blocks, but the
-- Figure rule must still see the image with its 'wikilink' class.
local embed_figure_filter = {
  -- A standalone ![[image.png]] becomes a Figure with the file name as caption. Obsidian
  -- has no captions: only real alias text becomes one.
  Figure = function(fig)
    local plain = fig.content[1]
    if #fig.content ~= 1 or not plain or plain.t ~= "Plain" or #plain.content ~= 1 then return nil end
    local img = plain.content[1]
    if img.t ~= "Image" or not is_wikilink(img) then return nil end
    local converted, caption = convert_embed_image(img)
    if converted.t ~= "Image" then
      return pandoc.Para({ converted })
    end
    if caption and caption ~= "" then
      fig.content = { pandoc.Plain({ converted }) }
      fig.caption = { long = { pandoc.Plain({ pandoc.Str(caption) }) } }
      return fig
    end
    return pandoc.Para({ converted })
  end,
}

local embed_inline_filter = {
  Image = function(img)
    if is_wikilink(img) then return (convert_embed_image(img)) end
    -- ![](image.png): Obsidian finds the file anywhere in the vault, pandoc would not.
    local decoded = img.src:gsub("%%(%x%x)", function(hex) return string.char(tonumber(hex, 16)) end)
    local abs = embeds[img.src] or embeds[decoded]
    if abs then
      img.src = abs
      return img
    end
  end,
}

---------------------------------------------------------------------------
-- 5. Wikilinks
---------------------------------------------------------------------------
local wikilink_filter = {
  Link = function(link)
    if not is_wikilink(link) then return nil end
    count("wikilinks")
    local text = stringify(link.content)
    if text == link.target and text:find("#", 1, true) then
      -- [[Note#Section]] without alias: display like Obsidian, "Note > Section".
      local note, section = text:match("^(.-)#%^?(.*)$")
      if note == "" then return pandoc.Span({ pandoc.Str(section) }) end
      return pandoc.Span({ pandoc.Str(note .. " > " .. section) })
    end
    return pandoc.Span(link.content)
  end,
}

---------------------------------------------------------------------------
function Pandoc(doc)
  doc.meta = load_embeds(doc.meta)
  if RULES.comments then doc.blocks = strip_comments_in_blocks(doc.blocks) end
  if RULES.blockids then doc = doc:walk(blockid_filter) end
  if RULES.callouts then doc = doc:walk(callout_filter) end
  if RULES.embeds then
    doc = doc:walk(embed_figure_filter)
    doc = doc:walk(embed_inline_filter)
  end
  if RULES.wikilinks then doc = doc:walk(wikilink_filter) end

  local parts = {}
  for _, key in ipairs({ "comments", "blockids", "callouts", "embeds", "embeds-skipped", "wikilinks" }) do
    if counts[key] then table.insert(parts, key .. "=" .. counts[key]) end
  end
  warn(#parts > 0 and ("Applied: " .. table.concat(parts, ", ")) or "No Obsidian syntax found.")
  return doc
end
