-- latex-header.lua · GutenPress
-- Appends the lines from the metadata field 'gutenpress-header' to header-includes.
-- Unlike --include-in-header, this keeps the header-includes of the note's own YAML.
function Meta(meta)
  local extra = meta["gutenpress-header"]
  if not extra then return nil end
  local includes = meta["header-includes"]
  if includes == nil then
    includes = pandoc.List()
  elseif pandoc.utils.type(includes) ~= "List" then
    includes = pandoc.List({ includes })
  end
  for _, blocks in ipairs(extra) do
    for _, block in ipairs(blocks) do
      if block.t == "CodeBlock" then
        includes:insert(pandoc.MetaBlocks({ pandoc.RawBlock("latex", block.text) }))
      end
    end
  end
  meta["header-includes"] = pandoc.MetaList(includes)
  meta["gutenpress-header"] = nil
  return meta
end
