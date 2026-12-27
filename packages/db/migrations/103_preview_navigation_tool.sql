-- Make navigation verification available to existing build agents that can edit.
-- Preserve all existing tool settings and allow administrators to change it later.
UPDATE mode_tool_config
SET allowed_tools = array_append(allowed_tools, 'verify_preview_navigation')
WHERE mode = 'agent'
  AND 'edit_file' = ANY(allowed_tools)
  AND NOT ('verify_preview_navigation' = ANY(allowed_tools));
