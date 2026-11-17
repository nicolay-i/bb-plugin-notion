Connect a Notion workspace to BB and work with its pages from the sidebar, agent tools, or CLI.

## What you can do

Search and read pages, create a private page or a child of an existing page, and edit page content. Use the Notion panel in BB, `notion_search`, `notion_fetch`, `notion_create_page`, `notion_update_page`, or `bb notion`.

## Connection and access

Sign in to a Notion account through the official Notion MCP service. The connection grants the permissions shown by Notion, including reading and editing content. BB stores the access credentials on the server. People who can access this BB server can use the connection.

Sign-in requires an HTTPS BB app address reachable from your browser and from Notion's redirect. The current sign-in route does not support BB Connect; the app address must be protected by a trusted private network, such as Tailscale. Search and page operations are available through BB Connect after sign-in.

## Current limitations

There is no disconnect button in the plugin. Revoke access from Notion's connection settings. The editor replaces a unique text fragment; a changed or unsupported page may need to be refreshed before editing. Local file synchronization is not included. If creating a page has an unknown outcome, search for it before trying again.
