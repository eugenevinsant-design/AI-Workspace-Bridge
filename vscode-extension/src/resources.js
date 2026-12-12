'use strict';
const os=require('node:os');
function systemStatus(){
  return {platform:process.platform,cpu_logical:os.cpus().length,load_average:os.loadavg(),memory_total:os.totalmem(),memory_free:os.freemem(),gpu:null,note:'CPU load averages are not available on Windows. GPU monitoring is not implemented.'};
}
module.exports={systemStatus};
