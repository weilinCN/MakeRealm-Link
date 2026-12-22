using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace MakeRealm.Windows {
    // The collapsed surface is the same HWND with a per-pixel alpha plane.
    // No desktop capture, window cache, conversation text, or extra owner.
    internal sealed class Capsule {
        const int WS_EX_LAYERED=0x80000;
        [DllImport("user32.dll",EntryPoint="GetWindowLongW")] static extern int Style(IntPtr h,int index);
        [DllImport("user32.dll",EntryPoint="SetWindowLongW",SetLastError=true)] static extern int Style(IntPtr h,int index,int value);
        [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
        [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h,IntPtr dc);
        [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
        [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
        [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr obj);
        [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc,IntPtr obj);
        [StructLayout(LayoutKind.Sequential,Pack=1)]
        struct Blend {public byte Operation, Flags, Opacity, Format;}
        [DllImport("user32.dll",SetLastError=true)]
        static extern bool UpdateLayeredWindow(IntPtr h,IntPtr screen,ref Point target,ref Size size,
            IntPtr dc,ref Point source,int key,ref Blend blend,int flags);
        [StructLayout(LayoutKind.Sequential)]
        struct Track {public int Size,Flags;public IntPtr Window;public int HoverTime;}
        [DllImport("user32.dll")] static extern bool TrackMouseEvent(ref Track e);
        [DllImport("user32.dll")] static extern IntPtr SetCapture(IntPtr h);
        [DllImport("user32.dll")] static extern void NotifyWinEvent(uint code,IntPtr window,int target,int child);

        readonly LinkFrame owner;
        bool hover, keyboard, pressed, tracking, minimized;
        int hit=-1;
        string before, description;
        public bool Active {get;private set;}
        Form Host {get {return owner.Window;}}
        internal Capsule(LinkFrame frame){owner=frame;}

        internal static GraphicsPath Round(float x,float y,float w,float h,float r) {
            float d=Math.Min(Math.Min(w,h),r*2f);
            var p=new GraphicsPath();
            p.AddArc(x,y,d,d,180,90);
            p.AddArc(x+w-d,y,d,d,270,90);
            p.AddArc(x+w-d,y+h-d,d,d,0,90);
            p.AddArc(x,y+h-d,d,d,90,90);
            p.CloseFigure();return p;
        }
        static readonly PointF[] mark={
            new PointF(0,32),new PointF(14,7),new PointF(19,7),new PointF(23.7f,15.5f),
            new PointF(30,4),new PointF(35,4),new PointF(48,32),new PointF(41,32),
            new PointF(32.3f,13),new PointF(21.9f,32),new PointF(14.9f,32),
            new PointF(20.2f,22),new PointF(16.5f,15.2f),new PointF(7,32)
        };
        static void Wash(Graphics g,GraphicsPath path,float x,float y,float w,float h,Color start,Color end,float angle) {
            using(var fill=new LinearGradientBrush(new RectangleF(x,y,w,h),start,end,angle))
                g.FillPath(fill,path);
        }
        static float Label(Graphics g,string text,float x,float mid,float size,bool bold,Brush ink) {
            using(var family=new FontFamily("Segoe UI"))
            using(var font=new Font(family,size,bold?FontStyle.Bold:FontStyle.Regular,GraphicsUnit.Pixel))
            using(var format=(StringFormat)StringFormat.GenericTypographic.Clone()){
                format.FormatFlags|=StringFormatFlags.NoWrap;
                format.LineAlignment=StringAlignment.Center;
                g.DrawString(text,font,ink,x,mid,format);
                return g.MeasureString(text,font,1000,format).Width;
            }
        }
        internal static Bitmap Draw(int width,int height,bool dark,int unread,bool hot,bool down,bool keys){
            // Four samples along each axis for curves and the brand artwork.
            // Keep the transparent corners at zero alpha all the way to DWM.
            int aa=4;
            var result=new Bitmap(width,height,PixelFormat.Format32bppPArgb);
            using(var buf=new Bitmap(width*aa,height*aa,PixelFormat.Format32bppPArgb))
            using(var g=Graphics.FromImage(buf)){
                float h=64f,w=width*64f/height;
                g.ScaleTransform(height*aa/64f,height*aa/64f);
                g.SmoothingMode=SmoothingMode.AntiAlias;
                g.TextRenderingHint=TextRenderingHint.AntiAlias;
                using(var lens=Round(.8f,.8f,w-1.6f,h-1.6f,32f)){
                    using(var b=new LinearGradientBrush(new RectangleF(0,0,w,h),Color.White,Color.Black,12f)){
                        b.InterpolationColors=new ColorBlend {
                            Colors=dark ? new []{Color.FromArgb(247,56,47,68),Color.FromArgb(250,42,44,68),Color.FromArgb(250,34,46,71),Color.FromArgb(247,33,62,74)} :
                                new []{Color.FromArgb(246,250,232,230),Color.FromArgb(248,235,230,250),Color.FromArgb(246,217,232,255),Color.FromArgb(244,210,244,240)},
                            Positions=new float[]{0,.33f,.69f,1}
                        };
                        g.FillPath(b,lens);
                    }
                    Wash(g,lens,0,0,w,h,Color.FromArgb(dark?19:106,255,255,255),Color.FromArgb(0,255,255,255),88f);
                    using(var border=new LinearGradientBrush(new RectangleF(0,0,w,h),
                              Color.FromArgb(dark?94:230,255,255,255),Color.FromArgb(dark?37:70,114,136,179),85f))
                    using(var pen=new Pen(border,1.2f))g.DrawPath(pen,lens);
                }
                var fg=dark ? Color.FromArgb(242,246,255):Color.FromArgb(28,43,71);
                bool badge=unread>0;
                float action=w-32, left=badge?13:w<216?14:17, logo=badge?26:w<216?28:31;
                string count=unread>99?"99+":unread.ToString();
                float widthBadge=count.Length==3?31:24;
                float bx=action-23-widthBadge;
                using(var ink=new SolidBrush(fg)) {
                    var saved=g.Save();
                    g.TranslateTransform(left,32-18*logo/48);
                    g.ScaleTransform(logo/48,logo/48);
                    g.FillPolygon(ink,mark);
                    g.Restore(saved);
                    float x=left+logo+(badge?7:w<216?8:10), space=(badge?bx-7:action-28)-x;
                    float size=Math.Min(15f,space/7.56f);
                    if(size>=12.4f) {
                        x+=Label(g,"MakeRealm",x,31.6f,size,true,ink)+3f;
                        Label(g,"Link",x,31.6f,size,false,ink);
                    } else {
                        Label(g,"Link",x+4,31.6f,16,true,ink);
                    }
                    if(badge) {
                        using(var chip=Round(bx,20,widthBadge,24,12))g.FillPath(ink,chip);
                        using(var color=new SolidBrush(dark?Color.FromArgb(38,47,69):Color.White))
                        using(var font=new Font("Segoe UI",12f,FontStyle.Bold,GraphicsUnit.Pixel))
                        using(var format=new StringFormat{Alignment=StringAlignment.Center,LineAlignment=StringAlignment.Center})
                            g.DrawString(count,font,color,new RectangleF(bx,19.5f,widthBadge,24),format);
                    }
                    float radius=down?16:18;
                    using(var shine=new SolidBrush(Color.FromArgb(dark?(hot?57:26):(hot?193:109),255,255,255)))
                    using(var edge=new Pen(Color.FromArgb(dark?39:145,255,255,255),1f)){
                        g.FillEllipse(shine,action-radius,32-radius,radius*2,radius*2);
                        g.DrawEllipse(edge,action-radius,32-radius,radius*2,radius*2);
                    }
                    if(keys)using(var p=new Pen(fg,1.35f))g.DrawEllipse(p,action-20,12,40,40);
                    using(var p=new Pen(Color.FromArgb(hot?255:205,fg),1.55f)){
                        p.StartCap=p.EndCap=LineCap.Round;p.LineJoin=LineJoin.Round;
                        g.TranslateTransform(action,32);
                        for(int n=0;n<2;n++){
                            g.DrawLines(p,new[]{new PointF(.9f,-6),new PointF(6,-6),new PointF(6,-.9f)});
                            g.DrawLine(p,5.4f,-5.4f,1.6f,-1.6f);
                            g.RotateTransform(180);
                        }
                    }
                }
                using(var outG=Graphics.FromImage(result)) {
                    outG.CompositingMode=CompositingMode.SourceCopy;
                    outG.InterpolationMode=InterpolationMode.HighQualityBicubic;
                    outG.PixelOffsetMode=PixelOffsetMode.HighQuality;
                    outG.DrawImage(buf,new Rectangle(0,0,width,height),new Rectangle(0,0,width*aa,height*aa),GraphicsUnit.Pixel);
                }
            }
            return result;
        }
        internal bool Begin() {
            if(Active)return true;
            var f=Host;
            IntPtr h=f.Handle;
            // Never override another user's opacity (e.g. a hidden test).
            int flags=Style(h,-20);
            if((flags&WS_EX_LAYERED)!=0 || f.ClientSize!=f.Size || !owner.CanFloat ||
                f.Width<=f.Height || f.Width>1200 || f.Height>360 || f.Height<28) return false;
            before=f.AccessibleName;description=f.AccessibleDescription;
            try {
                Active=true;
                minimized=f.WindowState==FormWindowState.Minimized;
                // The hidden WebView must not receive a queued Tab/Enter on restore.
                f.PreviewKeyDown+=PreviewKey;
                owner.View.Visible=false;
                if(f.ActiveControl==owner.View)f.ActiveControl=null;
                f.Region=null;
                f.AccessibleDescription="Tab 切换操作，Enter 或空格确认，Esc 还原主窗口，Shift+F10 打开菜单。";
                Describe();
                Style(h,-20,flags|WS_EX_LAYERED);
                if(!minimized && !Render()) {End();return false;}
                if(!minimized && f.Visible && Form.ActiveForm==f)f.Focus();
                return true;
            }catch {End();return false;}
        }
        internal void End() {
            if(!Active)return;
            Active=false;keyboard=minimized=false;
            Host.PreviewKeyDown-=PreviewKey;
            ClearPointer();
            if(Host.IsDisposed || !Host.IsHandleCreated)return;
            var h=Host.Handle;
            Style(h,-20,Style(h,-20)&~WS_EX_LAYERED);
            Host.AccessibleName=before;Host.AccessibleDescription=description;
            if(!owner.View.IsDisposed){
                owner.View.Visible=true;
                if(Form.ActiveForm==Host) owner.View.Focus();
            }
            Host.Invalidate(true);
        }
        void ClearPointer() {
            hover=pressed=tracking=false;hit=-1;
            if(Host.IsHandleCreated && Host.Capture)Native.ReleaseCapture();
        }
        void Describe() {
            string count=owner.Unread>99 ? "99+" : owner.Unread.ToString();
            string name="MakeRealm Link · "+(owner.Unread>0 ? count+" 条未读 · " : "")+
                        (keyboard ? "还原主窗口" : "展开聊天");
            if(Host.AccessibleName==name)return;
            Host.AccessibleName=name;
            if(Host.Visible && !minimized)
                NotifyWinEvent(0x800c,Host.Handle,-4,0); // EVENT_OBJECT_NAMECHANGE, OBJID_CLIENT
        }
        // WinForms can consume dialog keys before WndProc. Mark only the
        // capsule's own shortcuts as input on this form. No application hook.
        static bool Shortcut(Keys keys) {
            switch(keys) {
                case Keys.Tab: case Keys.Shift|Keys.Tab:
                case Keys.Enter: case Keys.Space: case Keys.Escape:
                case Keys.Apps: case Keys.Shift|Keys.F10:return true;
                default:return false;
            }
        }
        void PreviewKey(object sender,PreviewKeyDownEventArgs e) {
            if(Active && !minimized && Shortcut(e.KeyData))e.IsInputKey=true;
        }
        bool Key(Keys keys,bool repeat) {
            if(minimized || !Shortcut(keys))return false;
            if(repeat)return true;
            switch(keys & Keys.KeyCode) {
                case Keys.Tab:keyboard=!keyboard;Refresh();break;
                case Keys.Enter:case Keys.Space:owner.Post(keyboard?"restore":"expand");break;
                case Keys.Escape:owner.Post("restore");break;
                default:owner.Post("menu");break;
            }
            return true;
        }
        bool Render() {
            IntPtr screen=IntPtr.Zero,dc=IntPtr.Zero,tmp=IntPtr.Zero,old=IntPtr.Zero;
            var size=Host.Size;
            if(size.Width<60 || size.Height<28 || size.Width>1200 || size.Height>360)return false;
            using(var bitmap=Draw(size.Width,size.Height,owner.IsDark,owner.Unread,hover,pressed,keyboard)) {
                try {
                    var target=Host.Location;var origin=Point.Empty;
                    var blend=new Blend{Opacity=255,Format=1};
                    screen=GetDC(IntPtr.Zero);
                    dc=CreateCompatibleDC(screen);
                    tmp=bitmap.GetHbitmap(Color.FromArgb(0));
                    old=SelectObject(dc,tmp);
                    return UpdateLayeredWindow(Host.Handle,screen,ref target,ref size,dc,ref origin,0,ref blend,2);
                } finally {
                    if(old!=IntPtr.Zero)SelectObject(dc,old);
                    if(tmp!=IntPtr.Zero)DeleteObject(tmp);
                    if(dc!=IntPtr.Zero)DeleteDC(dc);
                    if(screen!=IntPtr.Zero)ReleaseDC(IntPtr.Zero,screen);
                }
            }
        }
        internal void Refresh() {
            if(!Active)return;
            Describe();
            if(!Host.Visible || minimized || Host.WindowState==FormWindowState.Minimized)return;
            try { if(Render())return; } catch {}
            End();owner.Post("restore");
        }
        int At(IntPtr pt){
            int x=(short)pt.ToInt64(),y=(short)(pt.ToInt64()>>16);
            if(x<0 || y<0 || x>=Host.Width || y>=Host.Height)return -1;
            return x>=Host.Width-Host.Height*.86?1:0;
        }
        internal bool Handle(ref Message m) {
            switch(m.Msg){
                case 0x5: // WM_SIZE. Repaint after WinForms has restored the client rectangle.
                    if(m.WParam==(IntPtr)1) {minimized=true;ClearPointer();}
                    else if(minimized && (m.WParam==IntPtr.Zero || m.WParam==(IntPtr)2)) {
                        minimized=false;
                        Host.BeginInvoke((Action)Refresh);
                    }
                    return false;
                case 0x18: // WM_SHOWWINDOW
                    if(m.WParam==IntPtr.Zero)ClearPointer();
                    return false;
                case 0x200: // mouse move
                    if(!tracking){
                        var t=new Track{Size=Marshal.SizeOf(typeof(Track)),Window=Host.Handle,Flags=2};
                        tracking=TrackMouseEvent(ref t);
                    }
                    bool hot=At(m.LParam)==1;
                    if(hot!=hover){hover=hot;Refresh();}
                    break;
                case 0x2a3:tracking=false;hover=false;Refresh();break;
                case 0x201:
                    hit=At(m.LParam);pressed=(hit==1);keyboard=false;
                    SetCapture(Host.Handle);Refresh();break;
                case 0x202:
                    int slot=hit;pressed=false;hit=-1;Native.ReleaseCapture();
                    if(slot>=0 && slot==At(m.LParam))owner.Post(slot==0?"expand-pointer":"restore-pointer");
                    else Refresh();
                    break;
                case 0x215:
                    if(hit!=-1){pressed=false;hit=-1;Refresh();}return false;
                case 0x7b:owner.Post("menu");break;
                case 0x100:case 0x104: // WM_KEYDOWN / WM_SYSKEYDOWN
                    if(!Key((Keys)(int)m.WParam|Control.ModifierKeys,
                            (m.LParam.ToInt64()&0x40000000)!=0))return false;
                    break;
                case 0x101:case 0x105:
                    if((Keys)(int)m.WParam!=Keys.Apps || Control.ModifierKeys!=Keys.None)return false;
                    break; // Don't also open the system context menu on Apps release.
                case 0x102: // TranslateMessage may enqueue a character for a handled key.
                    if(m.WParam!=(IntPtr)9 && m.WParam!=(IntPtr)13 &&
                       m.WParam!=(IntPtr)27 && m.WParam!=(IntPtr)32)return false;
                    break;
                default:return false;
            }
            m.Result=IntPtr.Zero;return true;
        }
    }
}
