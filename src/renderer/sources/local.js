// Files on this computer (folders, dropped files): nothing to fetch
const path = require('path')

module.exports = {
  id: 'local',
  label: 'Folder',
  icon: 'fa-folder',
  async fetch (file, ctx) {
    return file.path || path.join(ctx.dir, file.fileName)
  }
}
