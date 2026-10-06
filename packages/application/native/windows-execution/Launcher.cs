// Sestina Windows LPAC launcher. A transient per-run AppContainer profile is
// deleted before dispatch. No accounts, firewall rules or services are installed.
// A fresh staging tree and an owned desktop receive narrowly scoped ACLs; the
// temporary station ACE is removed on exit. The caller owns Run/Grant authority.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using Microsoft.Win32.SafeHandles;

internal static class Launcher {
  [StructLayout(LayoutKind.Sequential)] struct SecurityCapabilities { public IntPtr sid, capabilities; public uint count, reserved; }
  [StructLayout(LayoutKind.Sequential)] struct SidAttributes { public IntPtr sid; public uint attributes; }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct StartupInfo { public int cb; public string reserved, desktop, title; public uint x,y,xSize,ySize,xChars,yChars,fill,flags; public short show,reserved2; public IntPtr reservedPtr,input,output,error; }
  [StructLayout(LayoutKind.Sequential)] struct StartupInfoEx { public StartupInfo info; public IntPtr attributes; }
  [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr process, thread; public uint pid, tid; }
  [StructLayout(LayoutKind.Sequential)] struct BasicLimits { public long processTime,jobTime; public uint flags; public UIntPtr minWorking,maxWorking; public uint active; public UIntPtr affinity; public uint priority,scheduling; }
  [StructLayout(LayoutKind.Sequential)] struct IoCounters { public ulong readOps,writeOps,otherOps,readBytes,writeBytes,otherBytes; }
  [StructLayout(LayoutKind.Sequential)] struct ExtendedLimits { public BasicLimits basic; public IoCounters io; public UIntPtr processMemory,jobMemory,peakProcess,peakJob; }
  [StructLayout(LayoutKind.Sequential)] struct SecurityAttributes { public int length; public IntPtr descriptor; [MarshalAs(UnmanagedType.Bool)] public bool inherit; }
  [DllImport("userenv.dll",CharSet=CharSet.Unicode)] static extern int CreateAppContainerProfile(string name,string display,string description,IntPtr capabilities,uint count,out IntPtr sid);
  [DllImport("userenv.dll",CharSet=CharSet.Unicode)] static extern int DeleteAppContainerProfile(string name);
  [DllImport("advapi32.dll")] static extern IntPtr FreeSid(IntPtr sid);
  [DllImport("kernelbase.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool DeriveCapabilitySidsFromName(string name,out IntPtr groups,out uint groupCount,out IntPtr capabilities,out uint capabilityCount);
  [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr memory);
  [DllImport("advapi32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool ConvertStringSecurityDescriptorToSecurityDescriptor(string text,uint revision,out IntPtr descriptor,out uint length);
  [DllImport("user32.dll")] static extern IntPtr GetProcessWindowStation();
  [DllImport("user32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateDesktop(string name,IntPtr device,IntPtr mode,uint flags,uint access,ref SecurityAttributes attributes);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
  [DllImport("user32.dll",SetLastError=true)] static extern bool GetUserObjectSecurity(IntPtr handle,ref uint flags,byte[] descriptor,uint length,out uint needed);
  [DllImport("user32.dll",SetLastError=true)] static extern bool SetUserObjectSecurity(IntPtr handle,ref uint flags,byte[] descriptor);
  [DllImport("user32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool GetUserObjectInformation(IntPtr handle,int index,StringBuilder value,uint length,out uint needed);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr list,int count,int flags,ref IntPtr size);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr list,uint flags,IntPtr attribute,IntPtr value,IntPtr size,IntPtr previous,IntPtr returned);
  [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr list);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool CreateProcess(string app,StringBuilder command,IntPtr processAttributes,IntPtr threadAttributes,bool inherit,uint flags,IntPtr env,string cwd,ref StartupInfoEx startup,out ProcessInfo process);
  [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attributes,string name);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job,int kind,IntPtr data,uint size);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
  [DllImport("kernel32.dll",SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool TerminateJobObject(IntPtr job,uint code);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool TerminateProcess(IntPtr process,uint code);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle,uint milliseconds);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr process,out uint code);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool CreatePipe(out IntPtr read,out IntPtr write,ref SecurityAttributes attributes,int size);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetHandleInformation(IntPtr handle,uint mask,uint flags);
  [DllImport("advapi32.dll",SetLastError=true)] static extern bool OpenProcessToken(IntPtr process,uint access,out IntPtr token);
  [DllImport("advapi32.dll",SetLastError=true)] static extern bool GetTokenInformation(IntPtr token,int kind,IntPtr data,int size,out int returned);

  static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 4*1024*1024 };
  static readonly object OutputLock = new object();
  static long outputBytes;
  static IntPtr job;
  static volatile bool outputLimit, cancelled;
  static void Emit(object value) { lock(OutputLock) { Console.Out.WriteLine(Json.Serialize(value)); Console.Out.Flush(); } }
  static void Check(bool ok,string operation) { if(!ok) throw new Win32Exception(Marshal.GetLastWin32Error(),operation); }
  static IntPtr Structure(object value) { IntPtr p=Marshal.AllocHGlobal(Marshal.SizeOf(value)); Marshal.StructureToPtr(value,p,false); return p; }
  static void Attribute(IntPtr list,int key,IntPtr value,int size) { Check(UpdateProcThreadAttribute(list,0,new IntPtr(key),value,new IntPtr(size),IntPtr.Zero,IntPtr.Zero),"attribute_"+key); }
  static string Quote(string arg) { var b=new StringBuilder("\""); int n=0; foreach(char c in arg) { if(c=='\\') { n++; continue; } if(c=='\"') b.Append('\\',n*2+1); else b.Append('\\',n); b.Append(c); n=0; } return b.Append('\\',n*2).Append('"').ToString(); }
  static void StationGrant(IntPtr handle,SecurityIdentifier sid,bool add) {
    using(var mutex=new Mutex(false,"Local\\Sestina.WindowsExecution.StationAcl")) {
      try { mutex.WaitOne(); } catch(AbandonedMutexException) { }
      try {
        uint flags=4,needed; GetUserObjectSecurity(handle,ref flags,null,0,out needed);
        byte[] bytes=new byte[needed]; Check(GetUserObjectSecurity(handle,ref flags,bytes,needed,out needed),"read_station_acl");
        var security=new RawSecurityDescriptor(bytes,0); var acl=security.DiscretionaryAcl;
        for(int i=acl.Count-1;i>=0;i--) { var ace=acl[i] as CommonAce; if(ace!=null&&ace.SecurityIdentifier==sid) acl.RemoveAce(i); }
        if(add) acl.InsertAce(acl.Count,new CommonAce(AceFlags.None,AceQualifier.AccessAllowed,0x2037F,sid,false,null));
        byte[] updated=new byte[security.BinaryLength]; security.GetBinaryForm(updated,0); Check(SetUserObjectSecurity(handle,ref flags,updated),"write_station_acl");
      } finally { mutex.ReleaseMutex(); }
    }
  }
  static string PathChecked(string path) {
    if(String.IsNullOrEmpty(path)||path.Length>240||path.Length<3||!Char.IsLetter(path[0])||path[1]!=':'||path[2]!='\\'||path.IndexOf(':',2)>=0||path.IndexOf('\0')>=0||Path.GetFullPath(path)!=path) throw new Exception("windows_path_rejected");
    foreach(string part in path.Substring(3).Split('\\')) {
      if(part=="."||part==".."||part.EndsWith(".")||part.EndsWith(" ")||System.Text.RegularExpressions.Regex.IsMatch(part,@"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)",System.Text.RegularExpressions.RegexOptions.IgnoreCase)) throw new Exception("windows_path_rejected");
    }
    string cursor=path;
    while(cursor!=null) { if((File.Exists(cursor)||Directory.Exists(cursor))&&(File.GetAttributes(cursor)&FileAttributes.ReparsePoint)!=0) throw new Exception("windows_reparse_point_rejected"); cursor=Path.GetDirectoryName(cursor); }
    return path;
  }
  static void GrantTree(string directory,SecurityIdentifier sid) {
    PathChecked(directory);
    // Explicitly grant the package RX only. It cannot edit ACLs, replace files,
    // create output files, or turn an approved path into a reparse point.
    var acl=Directory.GetAccessControl(directory);
    acl.AddAccessRule(new FileSystemAccessRule(sid,FileSystemRights.ReadAndExecute,InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,PropagationFlags.None,AccessControlType.Allow));
    Directory.SetAccessControl(directory,acl);
    foreach(string path in Directory.GetFileSystemEntries(directory)) {
      if((File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0) throw new Exception("windows_reparse_point_rejected");
      if(Directory.Exists(path)) GrantTree(path,sid);
      else { var a=File.GetAccessControl(path); a.AddAccessRule(new FileSystemAccessRule(sid,FileSystemRights.ReadAndExecute,AccessControlType.Allow)); File.SetAccessControl(path,a); }
    }
  }
  static Thread Pump(IntPtr handle,string stream,int maximum) {
    var thread=new Thread(()=> {
      try { using(var file=new FileStream(new SafeFileHandle(handle,true),FileAccess.Read,8192,false)) {
        byte[] bytes=new byte[8192]; int count;
        while((count=file.Read(bytes,0,bytes.Length))>0) {
          if(Interlocked.Add(ref outputBytes,count)>maximum) { outputLimit=true; TerminateJobObject(job,123); break; }
          Emit(new { type="data", stream=stream, base64=Convert.ToBase64String(bytes,0,count) });
        }
      } } catch(IOException) { /* Job termination closes the pipe. */ }
    }); thread.IsBackground=true; thread.Start(); return thread;
  }
  static int Main(string[] args) {
    IntPtr sid=IntPtr.Zero,list=IntPtr.Zero,environment=IntPtr.Zero,inputRead=IntPtr.Zero,inputWrite=IntPtr.Zero,outputRead=IntPtr.Zero,outputWrite=IntPtr.Zero,errorRead=IntPtr.Zero,errorWrite=IntPtr.Zero;
    ProcessInfo process=new ProcessInfo(); var allocations=new List<IntPtr>(); bool started=false; string profile=null;
    IntPtr desktop=IntPtr.Zero,previousStation=IntPtr.Zero,desktopDescriptor=IntPtr.Zero;
    IntPtr groups=IntPtr.Zero,capabilityArray=IntPtr.Zero; uint groupCount=0,capabilityCount=0;
    try {
      Console.OutputEncoding=new UTF8Encoding(false);
      if(args.Length!=1) throw new Exception("launch_spec_required");
      string specPath=PathChecked(args[0]);
      var spec=Json.Deserialize<Dictionary<string,object>>(File.ReadAllText(specPath,Encoding.UTF8));
      bool interactive=spec.ContainsKey("interactive")&&(bool)spec["interactive"];
      string root=PathChecked((string)spec["root"]),exe=PathChecked((string)spec["executable"]);
      if(!exe.StartsWith(root+"\\",StringComparison.OrdinalIgnoreCase)||!specPath.StartsWith(root+"\\",StringComparison.OrdinalIgnoreCase)) throw new Exception("launch_outside_owned_root");
      int timeout=Convert.ToInt32(spec["timeoutMs"]),memory=Convert.ToInt32(spec["memoryBytes"]),cpu=Convert.ToInt32(spec["cpuSeconds"]),maximum=Convert.ToInt32(spec["maxOutputBytes"]);
      if(timeout<1||timeout>300000||memory<16777216||memory>1073741824||cpu<1||cpu>300||maximum<1||maximum>16777216) throw new Exception("invalid_resource_limits");
      // Windows startup needs a profile. Remove it after suspended creation and
      // before GO, so it cannot provide ambient writable disk or registry space.
      profile="Sestina.Run."+Guid.NewGuid().ToString("N");
      int hr=CreateAppContainerProfile(profile,profile,"Temporary Sestina execution",IntPtr.Zero,0,out sid);
      if(hr!=0) throw new Exception("windows_profile_create_"+hr);
      GrantTree(root,new SecurityIdentifier(sid));
      string desktopName="Sestina-"+Guid.NewGuid().ToString("N"); uint descriptorLength;
      string descriptor="D:(A;;GA;;;SY)(A;;GA;;;"+WindowsIdentity.GetCurrent().User.Value+")(A;;GA;;;"+new SecurityIdentifier(sid).Value+")S:(ML;;NW;;;LW)";
      Check(ConvertStringSecurityDescriptorToSecurityDescriptor(descriptor,1,out desktopDescriptor,out descriptorLength),"desktop_descriptor");
      var desktopSecurity=new SecurityAttributes { length=Marshal.SizeOf(typeof(SecurityAttributes)),descriptor=desktopDescriptor,inherit=false };
      previousStation=GetProcessWindowStation(); StationGrant(previousStation,new SecurityIdentifier(sid),true);
      var stationName=new StringBuilder(256); uint nameBytes; Check(GetUserObjectInformation(previousStation,2,stationName,512,out nameBytes),"station_name");
      desktop=CreateDesktop(desktopName,IntPtr.Zero,IntPtr.Zero,0,0x000F01FF,ref desktopSecurity); Check(desktop!=IntPtr.Zero,"create_desktop");
      job=CreateJobObject(IntPtr.Zero,null); Check(job!=IntPtr.Zero,"create_job");
      var limits=new ExtendedLimits();
      limits.basic.flags=0x2000|0x8|0x100|0x200|0x4; // kill-on-close, 1 process, memory, job CPU
      limits.basic.active=1; limits.basic.jobTime=cpu*10000000L;
      limits.processMemory=new UIntPtr((uint)memory); limits.jobMemory=new UIntPtr((uint)memory);
      IntPtr limitPtr=Structure(limits); allocations.Add(limitPtr);
      Check(SetInformationJobObject(job,9,limitPtr,(uint)Marshal.SizeOf(limits)),"set_job_limits");
      IntPtr ui=Structure((uint)255); allocations.Add(ui); Check(SetInformationJobObject(job,4,ui,4),"set_ui_limits");
      IntPtr listSize=IntPtr.Zero; InitializeProcThreadAttributeList(IntPtr.Zero,4,0,ref listSize);
      list=Marshal.AllocHGlobal(listSize); Check(InitializeProcThreadAttributeList(list,4,0,ref listSize),"initialize_attributes");
      Check(DeriveCapabilitySidsFromName("registryRead",out groups,out groupCount,out capabilityArray,out capabilityCount),"registry_read_capability");
      IntPtr registrySid=Marshal.ReadIntPtr(capabilityArray);
      IntPtr capabilityEntry=Structure(new SidAttributes { sid=registrySid,attributes=4 }); allocations.Add(capabilityEntry);
      IntPtr capabilities=Structure(new SecurityCapabilities { sid=sid, capabilities=capabilityEntry,count=1 }); allocations.Add(capabilities); Attribute(list,0x20009,capabilities,Marshal.SizeOf(typeof(SecurityCapabilities)));
      IntPtr lpac=Structure((uint)1); allocations.Add(lpac); Attribute(list,0x2000F,lpac,4);
      IntPtr childPolicy=Structure((uint)1); allocations.Add(childPolicy); Attribute(list,0x2000E,childPolicy,4);
      var sa=new SecurityAttributes { length=Marshal.SizeOf(typeof(SecurityAttributes)),inherit=true };
      Check(CreatePipe(out inputRead,out inputWrite,ref sa,8192),"stdin_pipe"); Check(SetHandleInformation(inputWrite,1,0),"stdin_owner");
      Check(CreatePipe(out outputRead,out outputWrite,ref sa,8192),"stdout_pipe"); Check(SetHandleInformation(outputRead,1,0),"stdout_owner");
      Check(CreatePipe(out errorRead,out errorWrite,ref sa,8192),"stderr_pipe"); Check(SetHandleInformation(errorRead,1,0),"stderr_owner");
      IntPtr handles=Marshal.AllocHGlobal(3*IntPtr.Size); allocations.Add(handles); Marshal.WriteIntPtr(handles,0,inputRead); Marshal.WriteIntPtr(handles,IntPtr.Size,outputWrite); Marshal.WriteIntPtr(handles,2*IntPtr.Size,errorWrite); Attribute(list,0x20002,handles,3*IntPtr.Size);
      var startup=new StartupInfoEx { attributes=list }; startup.info.cb=Marshal.SizeOf(typeof(StartupInfoEx)); startup.info.flags=0x100; startup.info.input=inputRead; startup.info.output=outputWrite; startup.info.error=errorWrite;
      startup.info.desktop=stationName.ToString()+"\\"+desktopName;
      var command=new StringBuilder(Quote(exe)); foreach(object arg in (System.Collections.IEnumerable)spec["args"]) command.Append(' ').Append(Quote((string)arg));
      var env=new SortedDictionary<string,string>(StringComparer.OrdinalIgnoreCase);
      env["SystemRoot"]=Environment.GetFolderPath(Environment.SpecialFolder.Windows); env["WINDIR"]=env["SystemRoot"];
      env["HOME"]=root; env["USERPROFILE"]=root; env["APPDATA"]=root; env["LOCALAPPDATA"]=root; env["TEMP"]=root; env["TMP"]=root; env["PATH"]=Path.GetDirectoryName(exe); env["PYTHONIOENCODING"]="utf-8"; env["PYTHONDONTWRITEBYTECODE"]="1";
      env["CODEX_HOME"]=root+"\\home"; env["DO_NOT_TRACK"]="1";
      if(interactive) {
        env["PI_CODING_AGENT_DIR"]=root+"\\pi";
        env["PI_OFFLINE"]="1"; env["PI_SKIP_VERSION_CHECK"]="1";
        env["PI_TELEMETRY_DISABLED"]="1"; env["PI_TELEMETRY"]="0";
        env["NODE_DISABLE_COMPILE_CACHE"]="1";
        env["SESTINA_PI_READONLY_SETTINGS"]="1";
        if(spec.ContainsKey("piEnvironment")) foreach(var pair in (Dictionary<string,object>)spec["piEnvironment"]) {
          // A public placeholder satisfies SDK setup. The real lease stays in
          // the parent broker and is never in a file, command line or child env.
          if(pair.Key!="OPENAI_API_KEY"||(string)pair.Value!="sestina-broker-placeholder") throw new Exception("windows_environment_rejected");
          env[pair.Key]=(string)pair.Value;
        }
      }
      var block=new StringBuilder(); foreach(var pair in env) block.Append(pair.Key).Append('=').Append(pair.Value).Append('\0'); block.Append('\0'); environment=Marshal.StringToHGlobalUni(block.ToString());
      Check(CreateProcess(exe,command,IntPtr.Zero,IntPtr.Zero,true,0x00080000|0x00000400|0x00000004|0x8,environment,root,ref startup,out process),"create_lpac_process");
      Check(AssignProcessToJobObject(job,process.process),"assign_job");
      hr=DeleteAppContainerProfile(profile); if(hr!=0) throw new Exception("windows_profile_remove_"+hr); profile=null;
      IntPtr token; Check(OpenProcessToken(process.process,8,out token),"open_child_token");
      try { IntPtr fact=Marshal.AllocHGlobal(4); try { int returned; Check(GetTokenInformation(token,29,fact,4,out returned),"appcontainer_token"); if(Marshal.ReadInt32(fact)!=1) throw new Exception("appcontainer_token_missing"); } finally { Marshal.FreeHGlobal(fact); } } finally { CloseHandle(token); }
      CloseHandle(inputRead); inputRead=IntPtr.Zero; CloseHandle(outputWrite); outputWrite=IntPtr.Zero; CloseHandle(errorWrite); errorWrite=IntPtr.Zero;
      Emit(new { type="ready", profile="windows-lpac-stdio-v1", pid=process.pid });
      // The parent rechecks Grant/generation/versions here; no user instruction
      // executes while waiting. EOF or any message except GO refuses dispatch.
      if(Console.ReadLine()!="GO") throw new Exception("dispatch_not_authorized");
      Check(ResumeThread(process.thread)!=UInt32.MaxValue,"resume_child"); started=true; Emit(new { type="started",pid=process.pid });
      IntPtr ownedInput=inputWrite;
      if(interactive) inputWrite=IntPtr.Zero;
      var cancellation=new Thread(()=> {
        if(!interactive) { if(Console.ReadLine()!="KEEP") { cancelled=true; TerminateJobObject(job,122); } return; }
        try { using(var input=new FileStream(new SafeFileHandle(ownedInput,true),FileAccess.Write,8192,false)) {
          long received=0; string line;
          while((line=Console.ReadLine())!=null) {
            if(line=="EOF") { input.Close(); continue; }
            if(!line.StartsWith("INPUT ")||line.Length>1398112) break;
            byte[] data=Convert.FromBase64String(line.Substring(6)); received+=data.Length;
            if(data.Length>1048576||received>16777216) break;
            input.Write(data,0,data.Length); input.Flush();
          }
        } } catch(Exception) { /* Parent loss or malformed control closes this task only. */ }
        cancelled=true; TerminateJobObject(job,122);
      }); cancellation.IsBackground=true; cancellation.Start();
      Thread outPump=Pump(outputRead,"stdout",maximum); outputRead=IntPtr.Zero;
      Thread errPump=Pump(errorRead,"stderr",maximum); errorRead=IntPtr.Zero;
      if(!interactive) { CloseHandle(inputWrite); inputWrite=IntPtr.Zero; } // analysis remains offline
      bool timedOut=WaitForSingleObject(process.process,(uint)timeout)==258;
      if(timedOut) { Check(TerminateJobObject(job,124),"timeout_kill"); WaitForSingleObject(process.process,5000); }
      uint exit; Check(GetExitCodeProcess(process.process,out exit),"exit_code");
      if(!outPump.Join(3000)||!errPump.Join(3000)) throw new Exception("pipe_cleanup_unconfirmed");
      Emit(new { type="exit",exitCode=exit,reason=cancelled?"cancelled":outputLimit?"output_limit_exceeded":timedOut?"time_limit_exceeded":null });
      return 0;
    } catch(Exception e) {
      string reason=e is Win32Exception?"windows_boundary_"+e.Message+"_"+((Win32Exception)e).NativeErrorCode:e.Message;
      if(!System.Text.RegularExpressions.Regex.IsMatch(reason,@"^[a-z0-9_\-]+$")) reason="windows_boundary_unavailable";
      Emit(new { type="error",started=started,reason=reason }); return 125;
    }
    finally {
      if(process.process!=IntPtr.Zero) { TerminateProcess(process.process,125); WaitForSingleObject(process.process,5000); }
      if(job!=IntPtr.Zero) CloseHandle(job);
      foreach(IntPtr h in new[] { process.thread,process.process,inputRead,inputWrite,outputRead,outputWrite,errorRead,errorWrite }) if(h!=IntPtr.Zero) CloseHandle(h);
      if(list!=IntPtr.Zero) { DeleteProcThreadAttributeList(list); Marshal.FreeHGlobal(list); }
      foreach(IntPtr p in allocations) Marshal.FreeHGlobal(p);
      if(environment!=IntPtr.Zero) Marshal.FreeHGlobal(environment);
      if(profile!=null&&DeleteAppContainerProfile(profile)!=0) Emit(new {type="error",started=started,reason="windows_cleanup_unconfirmed"});
      if(previousStation!=IntPtr.Zero&&sid!=IntPtr.Zero) { try { StationGrant(previousStation,new SecurityIdentifier(sid),false); } catch { Emit(new {type="error",started=started,reason="windows_cleanup_unconfirmed"}); } }
      if(desktop!=IntPtr.Zero) CloseDesktop(desktop); if(desktopDescriptor!=IntPtr.Zero) LocalFree(desktopDescriptor); if(sid!=IntPtr.Zero) FreeSid(sid);
      for(int i=0;i<groupCount;i++) LocalFree(Marshal.ReadIntPtr(groups,i*IntPtr.Size)); if(groups!=IntPtr.Zero) LocalFree(groups);
      for(int i=0;i<capabilityCount;i++) LocalFree(Marshal.ReadIntPtr(capabilityArray,i*IntPtr.Size)); if(capabilityArray!=IntPtr.Zero) LocalFree(capabilityArray);
    }
  }
}
