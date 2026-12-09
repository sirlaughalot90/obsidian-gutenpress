-- latex-alt-compat.lua · GutenPress
-- Only for old TeX distributions whose graphicx does not know the 'alt' key
-- ("Package keyval Error: alt undefined"). Removes image alt texts.
-- TeX Live 2025 and later do not need this; the option is off by default.
function Image(el)
  el.caption = {}
  return el
end
