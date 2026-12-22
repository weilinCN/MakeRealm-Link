using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;

namespace MakeRealm.Windows {
    // All measurements are logical. Text and geometry are redrawn at the
    // destination DPI, including on monitors to the left of the primary.
    internal sealed class Caption : Control {
        readonly LinkFrame owner;
        readonly ToolTip tips;
        readonly CaptionKey[] keys;
        internal Caption(LinkFrame frame) {
            owner=frame;
            SetStyle(ControlStyles.UserPaint|ControlStyles.AllPaintingInWmPaint|
                ControlStyles.ResizeRedraw|ControlStyles.OptimizedDoubleBuffer,true);
            TabStop=false;
            Name="LinkTitle"; AccessibleName="窗口操作"; AccessibleRole=AccessibleRole.TitleBar;
            tips=new ToolTip { InitialDelay=500,AutoPopDelay=4500,ReshowDelay=120,ShowAlways=true };
            keys=new CaptionKey[5];
            int i=0;
            foreach(string code in new string[]{"close","maximize","minimize","float","updates"}){
                keys[i]=new CaptionKey(owner,code);Controls.Add(keys[i++]);
            }
        }
        public bool ButtonAt(Point pt) {
            foreach(var b in keys) if(b.Visible && b.Bounds.Contains(pt))return true;
            return false;
        }
        internal void Arrange() {
            float scale=owner.Scale;
            Height=(int)Math.Round(38*scale);
            bool max=Native.IsZoomed(owner.Window.Handle);
            int right=Width-(max ? 0 : (int)Math.Round(7*scale));
            int top=max?0:(int)Math.Ceiling(6*scale);
            int cell=(int)Math.Round(42*scale);
            int height=Height-top-(max ? 0 : (int)Math.Round(3*scale));
            foreach(var key in keys) {
                if(key.Name=="updates") {
                    bool visible=owner.Chat && !String.IsNullOrEmpty(owner.VersionLabel);
                    key.Visible=visible;
                    int left=(int)Math.Round(10*scale);
                    key.SetBounds(left,top,(int)Math.Round((owner.UpdateAvailable?110:94)*scale),height);
                    string updateText=(owner.UpdateAvailable ? "有新版本 · " : "")+"检查更新 · "+owner.VersionLabel;
                    if(key.AccessibleName!=updateText){key.AccessibleName=updateText;tips.SetToolTip(key,updateText);}
                    key.Invalidate();
                    continue;
                }
                bool lens=key.Name=="float";
                if(lens) right-=(int)Math.Round(13*scale);
                key.Visible=!lens || (owner.Chat && owner.CanFloat);
                key.SetBounds(right-cell,top,cell,height);
                right-=cell;
                string title=key.Name=="close" ? owner.BackgroundClose ? "收起到系统托盘" : "关闭窗口" :
                    key.Name=="minimize" ? "最小化" : lens ? "切换到悬浮窗" : max ? "还原窗口" : "最大化";
                if(key.AccessibleName!=title) {key.AccessibleName=title;tips.SetToolTip(key,title);}
                key.Invalidate();
            }
            Invalidate();
        }
        protected override void OnResize(EventArgs e){base.OnResize(e);if(keys!=null && keys[4]!=null)Arrange();}
        protected override void OnPaintBackground(PaintEventArgs e){
            if(Width<1 || Height<1)return;
            var a=owner.IsDark ? Color.FromArgb(27,33,48):Color.FromArgb(241,242,249);
            var b=owner.IsDark ? Color.FromArgb(19,26,40):Color.FromArgb(246,249,253);
            using(var grad=new LinearGradientBrush(ClientRectangle,a,b,8f)){
                e.Graphics.FillRectangle(grad,ClientRectangle);
            }
            if(keys[3].Visible){
                int x=(keys[3].Right+keys[2].Left)/2, y=(int)Math.Round(12*owner.Scale);
                using(var pen=new Pen(owner.IsDark?Color.FromArgb(43,212,222,255): Color.FromArgb(37,49,71,110)))
                    e.Graphics.DrawLine(pen,x,y,x,Height-y);
            }
        }
        protected override void OnPaint(PaintEventArgs e) {
            // A second brand above the chat wordmark would waste a title row.
            // The rest of this strip is one continuous native drag target.
            if(owner.Chat && (owner.CanFloat || !String.IsNullOrEmpty(owner.VersionLabel)))return;
            var color=owner.IsDark?Color.FromArgb(205,215,234):Color.FromArgb(65,81,109);
            float s=owner.Scale;
            using(var font=new Font("Segoe UI",12.5f*s,FontStyle.Regular,GraphicsUnit.Pixel)) {
                var r=new Rectangle((int)(17*s),0,Math.Max(1,Width-(int)(180*s)),Height);
                TextRenderer.DrawText(e.Graphics,owner.Chat?"MakeRealm Link":owner.Window.Text,font,r,color,
                    TextFormatFlags.NoPadding|TextFormatFlags.VerticalCenter|TextFormatFlags.EndEllipsis|TextFormatFlags.SingleLine);
            }
        }
        protected override void WndProc(ref Message m){
            if(m.Msg==0x84) {m.Result=(IntPtr)(-1);return;} // resize, drag and double click via the parent
            base.WndProc(ref m);
        }
        protected override void Dispose(bool disposing){if(disposing) tips.Dispose();base.Dispose(disposing);}
    }

    internal sealed class CaptionKey : Button {
        readonly LinkFrame owner;
        bool hot, down;
        readonly Timer tween = new Timer {Interval=16};
        float mix;
        internal CaptionKey(LinkFrame frame,string action) {
            owner=frame;Name=action;
            SetStyle(ControlStyles.Selectable,false);
            SetStyle(ControlStyles.UserPaint|ControlStyles.SupportsTransparentBackColor|
                ControlStyles.OptimizedDoubleBuffer|ControlStyles.AllPaintingInWmPaint,true);
            FlatStyle=FlatStyle.Flat;
            BackColor=Color.Transparent;
            FlatAppearance.BorderSize=0;Text="";TabStop=false;
            AccessibleRole=AccessibleRole.PushButton;
            tween.Tick+=Fade;
        }
        void Fade(object sender,EventArgs e){
            float target=hot?1:0;
            mix+=(target-mix)*.35f;
            if(Math.Abs(target-mix)<.035f){mix=target;tween.Stop();}
            Invalidate();
        }
        void SetHot(bool value) {
            hot=value;
            if(SystemInformation.IsMenuAnimationEnabled&&!SystemInformation.HighContrast)tween.Start();
            else {mix=value?1:0;Invalidate();}
        }
        protected override void OnMouseEnter(EventArgs e){base.OnMouseEnter(e);SetHot(true);}
        protected override void OnMouseLeave(EventArgs e){base.OnMouseLeave(e);SetHot(false);down=false;}
        protected override void OnMouseDown(MouseEventArgs e){base.OnMouseDown(e);down=e.Button==MouseButtons.Left;Invalidate();}
        protected override void OnMouseUp(MouseEventArgs e){base.OnMouseUp(e);down=false;Invalidate();}
        protected override void OnMouseCaptureChanged(EventArgs e){base.OnMouseCaptureChanged(e);down=false;Invalidate();}
        protected override void OnClick(EventArgs e){owner.Post(Name);}
        void DrawVersion(Graphics g,float s,float mid,bool dark) {
            bool available=owner.UpdateAvailable;
            Color ink=available ? (dark?Color.FromArgb(175,217,253):Color.FromArgb(36,90,158))
                : (dark?Color.FromArgb(177,190,214):Color.FromArgb(87,104,131));
            if(mix>0 || available){
                using(var p=Capsule.Round(1,mid-12*s,Width-2,24*s,12*s))
                using(var bg=new SolidBrush(Color.FromArgb((int)((available?22:0)+mix*25),ink)))g.FillPath(bg,p);
            }
            var state=g.Save();
            g.TranslateTransform(16*s,mid);g.ScaleTransform(s,s);
            using(var pen=new Pen(ink,1.38f)){
                pen.StartCap=pen.EndCap=LineCap.Round;pen.LineJoin=LineJoin.Round;
                g.DrawArc(pen,-6,-6,12,12,192,310);
                g.DrawLines(pen,new[]{new PointF(-6.45f,-4.9f),new PointF(-5.85f,-.7f),new PointF(-2.1f,-2.45f)});
                g.DrawLine(pen,0,-2.8f,0,2.6f);
                g.DrawLines(pen,new[]{new PointF(-2.1f,.6f),new PointF(0,2.7f),new PointF(2.1f,.6f)});
            }
            g.Restore(state);
            var r=new Rectangle((int)(29*s),0,Width-(int)(31*s),(int)(2*mid));
            using(var font=new Font(available?"Microsoft YaHei UI":"Segoe UI",12.5f*s,FontStyle.Regular,GraphicsUnit.Pixel))
                TextRenderer.DrawText(g,available?"有新版本":"v"+owner.VersionLabel,font,r,ink,
                    TextFormatFlags.NoPadding|TextFormatFlags.VerticalCenter|TextFormatFlags.SingleLine);
        }
        protected override void Dispose(bool disposing){if(disposing)tween.Dispose();base.Dispose(disposing);}
        protected override void OnPaint(PaintEventArgs e){
            // Paint the continuous strip under each transparent hit target.
            Graphics g=e.Graphics;
            GraphicsState state=g.Save();
            g.TranslateTransform(-Left,-Top);
            InvokePaintBackground(Parent,new PaintEventArgs(g,Bounds));
            g.Restore(state);
            var s=owner.Scale;
            float cx=(float)Math.Floor(Width*.5f)+.5f,cy=(float)Math.Floor(Parent.Height*.5f)-Top+.5f;
            bool close=Name=="close",dark=owner.IsDark;
            var ink=dark?Color.FromArgb(205,217,239):Color.FromArgb(65,81,111);
            g.SmoothingMode=SmoothingMode.AntiAlias;
            if(Name=="updates"){DrawVersion(g,s,cy,dark);return;}
            g.TranslateTransform(cx,cy);
            if(mix>0 || down){
                Color fill=close ? (dark ? Color.FromArgb(133,57,66):Color.FromArgb(255,216,216)) :
                    (dark ? Color.FromArgb(65,79,104):Color.FromArgb(218,228,243));
                float radius=(down ? 12f : 13.5f)*s;
                using(var brush=new SolidBrush(Color.FromArgb((int)(mix*239),fill)))
                    g.FillEllipse(brush,-radius,-radius,radius*2,radius*2);
                if(close) ink=dark ? Color.FromArgb(255,222,222):Color.FromArgb(173,42,60);
            }
            g.ScaleTransform(s,s);
            if(down)g.ScaleTransform(.93f,.93f);
            using(var pen=new Pen(ink,1.42f)){
                pen.StartCap=pen.EndCap=LineCap.Round;pen.LineJoin=LineJoin.Round;
                if(close) {g.DrawLine(pen,-4.45f,-4.45f,4.45f,4.45f);g.DrawLine(pen,4.45f,-4.45f,-4.45f,4.45f);}
                else if(Name=="minimize")g.DrawLine(pen,-5,0,5,0);
                else if(Name=="maximize" && Native.IsZoomed(owner.Window.Handle)) {
                    using(var p=Capsule.Round(-5, -2.5f,7.6f,7.6f,1.7f))g.DrawPath(pen,p);
                    using(var p=new GraphicsPath()){
                        p.AddLine(-2.4f,-4.7f,3.6f,-4.7f);
                        p.AddArc(2f,-4.7f,3,3,270,90);p.AddLine(5,-3.2f,5,2.4f);
                        g.DrawPath(pen,p);
                    }
                }
                else if(Name=="maximize") {using(var p=Capsule.Round(-5,-5,10,10,2.1f))g.DrawPath(pen,p);}
                else {
                    using(var p=Capsule.Round(-8,-6,16,12,2.6f))g.DrawPath(pen,p);
                    using(var p=Capsule.Round(-1,-.5f,6.3f,4.2f,1.2f))
                    using(var brush=new SolidBrush(ink))g.FillPath(brush,p);
                }
            }
        }
    }
}
