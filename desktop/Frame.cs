// Native window controls. Keep the system sizing frame, caption gestures,
// keyboard shortcuts and taskbar identity. Never take a screenshot of a room.
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace MakeRealm.Windows {
    internal static class Native {
        [StructLayout(LayoutKind.Sequential)] internal struct Margins { public int L, R, T, B; }
        [StructLayout(LayoutKind.Sequential)] internal struct Rect { public int L, T, R, B; }
        [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int property, ref int value, int size);
        [DllImport("dwmapi.dll")] static extern int DwmExtendFrameIntoClientArea(IntPtr h, ref Margins m);
        [DllImport("user32.dll")] internal static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int w,int height,uint flags);
        [DllImport("user32.dll")] internal static extern bool IsZoomed(IntPtr h);
        [DllImport("user32.dll")] internal static extern bool IsIconic(IntPtr h);
        [DllImport("user32.dll")] static extern int GetDpiForWindow(IntPtr h);
        [DllImport("user32.dll")] internal static extern IntPtr SendMessage(IntPtr h,int msg,IntPtr w,IntPtr l);
        [DllImport("user32.dll")] internal static extern bool ReleaseCapture();

        internal static float Scale(IntPtr handle) {
            try { return Math.Max(1,GetDpiForWindow(handle)/96f); }
            catch(EntryPointNotFoundException) { return 1f; }
        }

        static void Set(IntPtr h, int key, int value) { DwmSetWindowAttribute(h,key,ref value,4); }
        internal static void Frame(IntPtr h, bool compact, bool dark) {
            // No inherited Mica, caption paint, one-pixel extension or second
            // clipping mask behind a custom translucent surface.
            var m = new Margins();
            DwmExtendFrameIntoClientArea(h, ref m);
            Set(h,38,1);                       // DWMSBT_NONE
            Set(h,20,dark ? 1 : 0);
            Set(h,34,-2);                      // DWMWA_COLOR_NONE
            Set(h,35,dark ? 0x251b16 : 0xfcf7f5);
            Set(h,33,compact ? 1 : 2);
            Set(h,2,compact ? 1 : 0);          // DISABLED / USEWINDOWSTYLE
        }
        internal static void Recalculate(IntPtr h) { SetWindowPos(h,IntPtr.Zero,0,0,0,0,0x37); }
    }

    public sealed class LinkFrame : NativeWindow, IDisposable {
        internal readonly Form Window;
        internal readonly Control View;
        internal readonly bool Chat;
        readonly Caption strip;
        readonly Action<string> dispatch;
        readonly Capsule capsule;
        bool floating, disposed;
        Rectangle restored;
        int omittedTop;
        public bool IsFloating {get {return floating;}}
        public bool IsLayered {get {return capsule.Active;}}
        public bool IsDark {get; private set;}
        public int BarHeight {get {return floating ? 0 : strip.Height;}}
        public bool CanFloat {get; private set;}
        public int Unread {get; private set;}
        public string VersionLabel {get; private set;}
        public bool UpdateAvailable {get; private set;}
        public void VersionStatus(string version,bool available) {
            if(disposed || !Chat)return;
            VersionLabel=version; UpdateAvailable=available;
            strip.Arrange();
        }
        bool park;
        public bool BackgroundClose {
            get {return park;}
            set {park=value;strip.Arrange();}
        }
        internal float Scale {get {return Native.Scale(Window.Handle);}}

        public LinkFrame(Form window, Control view, bool chat, bool dark, Action<string> callback) {
            Window=window; View=view; Chat=chat; IsDark=dark; dispatch=callback;
            capsule = new Capsule(this);
            strip = new Caption(this);
            window.SuspendLayout();
            try {
                window.HandleCreated+=Created;
                window.FormClosed+=Closed;
                window.Disposed+=Closed;
                window.SizeChanged+=Resized;
                window.VisibleChanged+=Shown;
                window.Controls.Add(strip);
                strip.Dock=DockStyle.Top;
                strip.SendToBack();
                Attach();
                UpdateColors();
                Resized(null,null);
            } finally { window.ResumeLayout(true); }
        }

        void Created(object sender,EventArgs e) { if(!disposed)Attach(); }
        void Attach() {
            if(Handle!=Window.Handle) {
                if (Handle!=IntPtr.Zero) ReleaseHandle();
                AssignHandle(Window.Handle);
            }
            Native.Frame(Handle,floating,IsDark);
            Native.Recalculate(Handle);
        }
        void UpdateColors() {
            Window.BackColor=Color.FromArgb(IsDark ? 0x17 : 0xf4,IsDark ? 0x1d : 0xf6,IsDark ? 0x2d : 0xfc);
            Native.Frame(Handle,floating,IsDark);
            strip.Invalidate(true);
        }
        void Shown(object sender,EventArgs e) {
            if(Window.Visible && capsule.Active) capsule.Refresh();
        }
        void Resized(object sender,EventArgs e) {
            if(!disposed && !floating && Window.WindowState!=FormWindowState.Minimized)
                strip.Arrange();
        }
        internal void Post(string command) {
            if (disposed) return;
            Window.BeginInvoke((Action)(()=>{
                if(disposed) return;
                if(command=="close") Window.Close();
                else if(command=="minimize") Window.WindowState=FormWindowState.Minimized;
                else if(command=="maximize") Window.WindowState=(Window.WindowState==FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized);
                else dispatch(command);
            }));
        }
        public void Page(bool dark, bool ready, int count) {
            if(disposed) return;
            bool tint=dark!=IsDark, layout=ready!=CanFloat;
            count=Math.Max(0,Math.Min(count,100));
            bool dirty=tint || Unread!=count;
            Unread=count; IsDark=dark; CanFloat=ready;
            if(tint) UpdateColors();
            if(layout) strip.Arrange();
            if(dirty && capsule.Active) capsule.Refresh();
        }
        public void Compact(bool value) {
            if(disposed) return;
            capsule.End();
            restored=Rectangle.Empty;
            floating=value;
            strip.Visible=!value;
            if(!value)strip.Arrange();
            Native.Frame(Window.Handle,value,IsDark);
            Native.Recalculate(Window.Handle);
        }
        public bool StartCapsule() { return !disposed && floating && capsule.Begin(); }
        public void EndCapsule() { capsule.End(); }
        public Bitmap SampleCapsule(int width, int height, bool dark, int unread, bool hover) {
            if(width<60 || height<30 || width>1200 || height>360) throw new ArgumentOutOfRangeException();
            return Capsule.Draw(width,height,dark,unread,hover,false,false);
        }

        void SizeTransition(int state) {
            if(state==2 || (state==1 && restored.IsEmpty)) {
                restored=Window.RestoreBounds;
            } else if(state==0 && !restored.IsEmpty) {
                Rectangle expected=restored;
                restored=Rectangle.Empty;
                Window.BeginInvoke((Action)(()=>{
                    if(disposed || floating || Window.WindowState!=FormWindowState.Normal)return;
                    // WinForms may add the default caption a second time when
                    // restoring a saved client size. Correct only that exact
                    // discrepancy, never a new snap, user resize, or DPI move.
                    var r=Window.Bounds;
                    if(omittedTop>0 && r.Location==expected.Location && r.Width==expected.Width &&
                       r.Height-expected.Height==omittedTop)
                        Window.Height=expected.Height;
                }));
            }
        }

        protected override void WndProc(ref Message m) {
            if (disposed) {base.WndProc(ref m);return;}
            if (capsule.Active && capsule.Handle(ref m)) return;
            if (!floating && m.Msg==0x83 && m.WParam!=IntPtr.Zero && m.LParam!=IntPtr.Zero && !Native.IsIconic(Handle)) {
                // Leave the invisible side and bottom resize gutters to Windows.
                // Use the original top before DefWindowProc deducts the caption.
                var original=(Native.Rect)Marshal.PtrToStructure(m.LParam,typeof(Native.Rect));
                base.WndProc(ref m);
                var client=(Native.Rect)Marshal.PtrToStructure(m.LParam,typeof(Native.Rect));
                if(!Native.IsZoomed(Handle) && client.T>original.T)omittedTop=client.T-original.T;
                client.T=original.T;
                if(Native.IsZoomed(Handle)) {
                    var work=Screen.FromHandle(Handle).WorkingArea;
                    client.T=Math.Max(client.T,work.Top);
                }
                Marshal.StructureToPtr(client,m.LParam,false);
                m.Result=IntPtr.Zero;
                return;
            }
            if(!floating && m.Msg==0x84) {
                long param=m.LParam.ToInt64();
                Point pt=Window.PointToClient(new Point((short)param,(short)(param>>16)));
                if(pt.Y>=0 && pt.Y<strip.Height && pt.X>=0 && pt.X<Window.ClientSize.Width) {
                    int side=(int)Math.Ceiling(6*Scale);
                    if(pt.Y<side && !Native.IsZoomed(Handle)) {
                        m.Result=(IntPtr)(pt.X<side*2 ? 13 : pt.X>=Window.ClientSize.Width-side*2 ? 14 : 12);
                    } else m.Result=(IntPtr)(strip.ButtonAt(pt) ? 1 : 2); // client or HTCAPTION
                    return;
                }
            }
            int msg=m.Msg;
            base.WndProc(ref m);
            if (disposed || !Window.IsHandleCreated) return;
            if(msg==5 && !floating) SizeTransition((int)m.WParam);
            if(msg==0x2e0) {strip.Arrange();if(capsule.Active) capsule.Refresh();}
            if(msg==0x31e || msg==0x31a || msg==0x1a) Native.Frame(Window.Handle,floating,IsDark);
        }

        void Closed(object sender,EventArgs args) { Dispose(); }
        public void Dispose() {
            if(disposed) return;
            disposed=true;
            capsule.End();
            Window.HandleCreated-=Created;
            Window.FormClosed-=Closed;
            Window.Disposed-=Closed;
            Window.SizeChanged-=Resized;
            Window.VisibleChanged-=Shown;
            if(Handle!=IntPtr.Zero) ReleaseHandle();
            strip.Dispose();
        }
    }
}
