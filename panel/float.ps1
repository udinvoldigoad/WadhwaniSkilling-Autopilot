# Panel mengambang (WPF): tanpa bingkai, selalu di atas, bisa digeser.
# Dijalankan oleh src/panel.ts. Isi diambil dari $Url/api/view tiap detik; tombol = POST ke panel.
# File ini sengaja ASCII saja (PowerShell 5.1 membaca .ps1 tanpa BOM sebagai ANSI).
param([string]$Url = "http://127.0.0.1:4317")
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase

[xml]$xaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="Panel Bot Wadhwani" Width="324" SizeToContent="Height"
        WindowStyle="None" AllowsTransparency="True" Background="Transparent"
        Topmost="True" ShowInTaskbar="True" ResizeMode="NoResize"
        FontFamily="Segoe UI" UseLayoutRounding="True" TextOptions.TextFormattingMode="Display">
  <Window.Resources>
    <Style x:Key="Btn" TargetType="Button">
      <Setter Property="Foreground" Value="#E6E9E7"/>
      <Setter Property="Background" Value="#2B302E"/>
      <Setter Property="FontSize" Value="13"/>
      <Setter Property="FontWeight" Value="SemiBold"/>
      <Setter Property="Padding" Value="12,9"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Focusable" Value="False"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border x:Name="b" Background="{TemplateBinding Background}" CornerRadius="9" Padding="{TemplateBinding Padding}">
              <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsMouseOver" Value="True"><Setter TargetName="b" Property="Opacity" Value="0.86"/></Trigger>
              <Trigger Property="IsPressed" Value="True"><Setter TargetName="b" Property="Opacity" Value="0.7"/></Trigger>
              <Trigger Property="IsEnabled" Value="False"><Setter TargetName="b" Property="Opacity" Value="0.4"/></Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
    <Style x:Key="Primary" TargetType="Button" BasedOn="{StaticResource Btn}">
      <Setter Property="Background" Value="#4FB89B"/>
      <Setter Property="Foreground" Value="#0C1A15"/>
    </Style>
    <Style x:Key="Row" TargetType="Button" BasedOn="{StaticResource Btn}">
      <Setter Property="Background" Value="Transparent"/>
      <Setter Property="Padding" Value="12,9"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border x:Name="b" Background="{TemplateBinding Background}" CornerRadius="10" Padding="{TemplateBinding Padding}">
              <ContentPresenter HorizontalAlignment="Stretch" VerticalAlignment="Center"/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsMouseOver" Value="True"><Setter TargetName="b" Property="Background" Value="#14FFFFFF"/></Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
    <Style x:Key="Ghost" TargetType="Button" BasedOn="{StaticResource Btn}">
      <Setter Property="Background" Value="Transparent"/>
      <Setter Property="Foreground" Value="#8E9591"/>
      <Setter Property="Padding" Value="0"/>
      <Setter Property="Width" Value="28"/>
      <Setter Property="Height" Value="28"/>
      <Setter Property="FontFamily" Value="Segoe MDL2 Assets"/>
      <Setter Property="FontSize" Value="10"/>
    </Style>
  </Window.Resources>

  <Border x:Name="Card" Margin="14" CornerRadius="16" Background="#1B1E1D" BorderBrush="#2F3432" BorderThickness="1">
    <Border.Effect><DropShadowEffect BlurRadius="20" ShadowDepth="4" Opacity="0.5" Color="#000000"/></Border.Effect>
    <StackPanel>
      <!-- Kepala: titik status + teks status + ringkas/tutup. Seret dari sini (atau bagian kosong mana pun). -->
      <Grid Margin="16,10,8,0" Height="30">
        <Grid.ColumnDefinitions>
          <ColumnDefinition Width="Auto"/><ColumnDefinition/><ColumnDefinition Width="Auto"/><ColumnDefinition Width="Auto"/><ColumnDefinition Width="Auto"/>
        </Grid.ColumnDefinitions>
        <Ellipse x:Name="Dot" Width="8" Height="8" Fill="#8E9591" VerticalAlignment="Center"/>
        <TextBlock x:Name="Status" Grid.Column="1" Margin="9,0,6,0" VerticalAlignment="Center" Foreground="#8E9591"
                   FontSize="12" FontWeight="SemiBold" Text="Menghubungkan" TextTrimming="CharacterEllipsis"/>
        <Button x:Name="BtnSettings" Grid.Column="2" Style="{StaticResource Ghost}" FontSize="12" Content="&#xE713;" ToolTip="Pengaturan AI"/>
        <Button x:Name="BtnMin" Grid.Column="3" Style="{StaticResource Ghost}" Content="&#xE921;" ToolTip="Ringkas"/>
        <Button x:Name="BtnClose" Grid.Column="4" Style="{StaticResource Ghost}" Content="&#xE8BB;" ToolTip="Sembunyikan panel (Enter di terminal untuk membuka lagi)"/>
      </Grid>

      <StackPanel x:Name="Body" Margin="18,6,18,18">
        <TextBlock x:Name="Headline" Foreground="#F3F5F4" FontSize="20" FontWeight="SemiBold" TextWrapping="Wrap" Text="Menghubungkan..."/>
        <TextBlock x:Name="Detail" Foreground="#9BA29E" FontSize="12.5" Margin="0,4,0,0"
                   TextWrapping="Wrap" MaxHeight="36" TextTrimming="CharacterEllipsis"/>

        <!-- Progres: "Pelajaran 3 dari 8" + bar tipis (cuma saat jalan) -->
        <StackPanel x:Name="Prog" Margin="0,14,0,0" Visibility="Collapsed">
          <TextBlock x:Name="ProgText" Foreground="#9BA29E" FontSize="11.5"/>
          <Grid x:Name="ProgBar" Height="4" Margin="0,6,0,0">
            <Grid.ColumnDefinitions><ColumnDefinition Width="0*"/><ColumnDefinition Width="1*"/></Grid.ColumnDefinitions>
            <Border Grid.ColumnSpan="2" CornerRadius="2" Background="#2B302E"/>
            <Border Grid.Column="0" CornerRadius="2" Background="#4FB89B"/>
          </Grid>
        </StackPanel>

        <Border x:Name="Note" CornerRadius="10" Padding="12,10" Margin="0,14,0,0" Visibility="Collapsed">
          <StackPanel>
            <TextBlock x:Name="NoteText" TextWrapping="Wrap" FontSize="12.5" LineHeight="18"/>
            <Button x:Name="BtnNote" Style="{StaticResource Primary}" Margin="0,10,0,0" Padding="12,7" Visibility="Collapsed"/>
          </StackPanel>
        </Border>

        <!-- Masalah yang TIDAK menghentikan bot: dikumpulkan, dibuka kalau diklik -->
        <Border x:Name="Issues" CornerRadius="10" Background="#24211B" Margin="0,12,0,0" Visibility="Collapsed">
          <StackPanel>
            <Button x:Name="BtnIssues" Style="{StaticResource Row}" ToolTip="Klik untuk lihat daftarnya">
              <Grid>
                <Grid.ColumnDefinitions><ColumnDefinition Width="Auto"/><ColumnDefinition/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
                <TextBlock FontFamily="Segoe MDL2 Assets" Text="&#xE7BA;" Foreground="#F0B35A" FontSize="12" VerticalAlignment="Center"/>
                <TextBlock x:Name="IssuesTitle" Grid.Column="1" Margin="8,0,0,0" Foreground="#E9D9B8" FontSize="12.5" FontWeight="SemiBold" VerticalAlignment="Center"/>
                <TextBlock x:Name="IssuesChev" Grid.Column="2" FontFamily="Segoe MDL2 Assets" Text="&#xE70D;" Foreground="#9B9483" FontSize="9" VerticalAlignment="Center"/>
              </Grid>
            </Button>
            <StackPanel x:Name="IssuesBody" Margin="12,0,12,10" Visibility="Collapsed">
              <TextBlock x:Name="IssueList" Foreground="#CFC6B4" FontSize="12" TextWrapping="Wrap" LineHeight="19"/>
              <Button x:Name="BtnShot" Style="{StaticResource Btn}" Background="#1AFFFFFF" Padding="10,5" FontSize="12"
                      Margin="0,8,0,0" HorizontalAlignment="Left" Content="Lihat tangkapan layar" Visibility="Collapsed"/>
            </StackPanel>
          </StackPanel>
        </Border>

        <TextBlock x:Name="Err" Foreground="#F28B82" FontSize="12" TextWrapping="Wrap" Margin="0,10,0,0" Visibility="Collapsed"/>

        <UniformGrid x:Name="Actions" Rows="1" Margin="0,16,0,0">
          <Button x:Name="BtnMain" Style="{StaticResource Primary}" Margin="0,0,4,0"/>
          <Button x:Name="BtnAlt" Style="{StaticResource Btn}" Margin="4,0,0,0"/>
        </UniformGrid>

        <!-- Ulangi aktivitas yang sedang dibuka di Chrome (walau sudah tercentang) -->
        <Button x:Name="BtnRedo" Style="{StaticResource Btn}" Background="Transparent" Foreground="#9BA29E"
                Padding="0,6" Margin="0,8,0,0" FontSize="12" FontWeight="Normal" HorizontalAlignment="Center"
                Content="Ulangi aktivitas yang sedang terbuka"
                ToolTip="Buka dulu aktivitasnya (mis. Pikirkan 2) di Chrome, lalu klik ini. Bot mengerjakan ulang walau sudah tercentang."/>

        <!-- Baris bawah: batas pelajaran (saat siap) / waktu aktivitas terakhir (saat jalan) -->
        <Grid x:Name="Foot" Margin="0,12,0,0">
          <StackPanel x:Name="Limit" Orientation="Horizontal" VerticalAlignment="Center">
            <TextBlock Text="Berhenti setelah" Foreground="#8E9591" FontSize="12" VerticalAlignment="Center"/>
            <Button x:Name="BtnLess" Style="{StaticResource Ghost}" Width="22" Height="22" Margin="6,0,0,0" FontSize="9" Content="&#xE949;"/>
            <TextBlock x:Name="MaxText" Text="4" Foreground="#E6E9E7" FontSize="12.5" FontWeight="SemiBold" MinWidth="18" TextAlignment="Center" VerticalAlignment="Center"/>
            <Button x:Name="BtnMore" Style="{StaticResource Ghost}" Width="22" Height="22" FontSize="9" Content="&#xE948;"/>
            <TextBlock Text="pelajaran" Foreground="#8E9591" FontSize="12" Margin="4,0,0,0" VerticalAlignment="Center"/>
          </StackPanel>
          <TextBlock x:Name="Last" Foreground="#6F7672" FontSize="11.5" VerticalAlignment="Center" Visibility="Collapsed"/>
        </Grid>
      </StackPanel>
    </StackPanel>
  </Border>
</Window>
'@

$win = [Windows.Markup.XamlReader]::Load((New-Object System.Xml.XmlNodeReader $xaml))
$ui = @{}
foreach ($n in "Card","Dot","Status","BtnSettings","BtnMin","BtnClose","Body","Headline","Detail","Note","NoteText","BtnNote",
               "Err","Actions","BtnMain","BtnAlt","BtnRedo","Prog","ProgText","ProgBar","Issues","BtnIssues","IssuesTitle","IssuesChev","IssuesBody","IssueList","BtnShot","Foot","Limit","BtnLess","MaxText","BtnMore","Last") {
  $ui[$n] = $win.FindName($n)
}
$brush = { param($hex) [Windows.Media.BrushConverter]::new().ConvertFromString($hex) }

$script:view = $null
$script:max = 0          # 0 = belum dibaca dari server
$script:compact = $false
$script:moved = $false   # sudah digeser pengguna -> jangan ditempel ke pojok lagi
$script:fails = 0
$script:busy = $false
$script:issuesOpen = $false
$script:issuesSeen = 0  # jumlah masalah terakhir yang dilihat (buka otomatis kalau bertambah saat selesai)

function Invoke-Panel([string]$path, $body) {
  $wc = New-Object System.Net.WebClient
  $wc.Encoding = [Text.Encoding]::UTF8
  if ($null -eq $body) { return $wc.DownloadString("$Url$path") | ConvertFrom-Json }
  $wc.Headers.Add("Content-Type", "application/json")
  $wc.Headers.Add("X-Panel", "1")
  try {
    return $wc.UploadString("$Url$path", "POST", ($body | ConvertTo-Json -Compress)) | ConvertFrom-Json
  } catch [System.Net.WebException] {
    $r = $_.Exception.Response
    if ($r) {
      $txt = (New-Object IO.StreamReader($r.GetResponseStream(), [Text.Encoding]::UTF8)).ReadToEnd()
      try { return $txt | ConvertFrom-Json } catch { }
    }
    return @{ error = "Panel tidak bisa dihubungi" }
  }
}

function Set-Visible($el, [bool]$on) { $el.Visibility = if ($on) { "Visible" } else { "Collapsed" } }

$tones = @{
  idle = @("#8E9591", "#8E9591")
  run  = @("#4FB89B", "#7FD3BA")
  wait = @("#F0B35A", "#F0B35A")
  bad  = @("#F28B82", "#F28B82")
  done = @("#4FB89B", "#7FD3BA")
  warn = @("#F0B35A", "#F0B35A")
}
$notes = @{
  wait = @("#33291A", "#F3C27A")
  help = @("#3A2020", "#F6A9A2")
  info = @("#202A33", "#A9C8E8")
}

function Render {
  $v = $script:view
  if ($null -eq $v) {
    $ui.Dot.Fill = & $brush "#F0B35A"; $ui.Status.Text = "Menghubungkan ke panel..."
    return
  }
  if ($script:max -eq 0) { $script:max = [int]$v.max }
  $t = $tones[$v.tone]; if (-not $t) { $t = $tones.idle }
  $ui.Dot.Fill = & $brush $t[0]
  $ui.Status.Foreground = & $brush $t[1]
  $ui.Status.Text = if ($script:compact) { $v.headline } else { $v.status }
  $ui.Headline.Text = $v.headline
  $ui.Detail.Text = $v.detail
  Set-Visible $ui.Detail ([bool]$v.detail)

  # Catatan: hanya muncul kalau perlu tindakan
  $n = $v.note
  Set-Visible $ui.Note ($null -ne $n)
  if ($n) {
    $c = $notes[$n.kind]
    $ui.Note.Background = & $brush $c[0]
    $ui.NoteText.Foreground = & $brush $c[1]
    $ui.NoteText.Text = $n.text
    $ui.BtnNote.Content = $n.action
    # Hijau cuma untuk "Sudah, lanjutkan"; tautan lain tombol biasa (biar nggak ada dua tombol utama)
    $ui.BtnNote.Style = $win.FindResource($(if ($n.kind -eq "wait") { "Primary" } else { "Btn" }))
    # Nilai lokal menimpa Style -> hapus dulu, kalau nggak "Sudah, lanjutkan" ikut abu-abu setelah catatan merah
    $ui.BtnNote.ClearValue([Windows.Controls.Control]::BackgroundProperty)
    if ($n.kind -ne "wait") { $ui.BtnNote.Background = & $brush "#1AFFFFFF" }
    Set-Visible $ui.BtnNote ([bool]$n.action)
  }

  # Progres pelajaran
  $p = $v.progress
  Set-Visible $ui.Prog ($null -ne $p)
  if ($p) {
    $doneN = [Math]::Min([int]$p.done, [int]$p.max)
    $ui.ProgText.Text = "Pelajaran $([Math]::Min($doneN + 1, [int]$p.max)) dari $($p.max)"
    $ui.ProgBar.ColumnDefinitions[0].Width = New-Object Windows.GridLength($doneN, "Star")
    $ui.ProgBar.ColumnDefinitions[1].Width = New-Object Windows.GridLength(([int]$p.max - $doneN), "Star")
  }

  # Perlu dicek nanti (nggak menghentikan bot)
  $iss = @($v.issues)
  Set-Visible $ui.Issues ($iss.Count -gt 0)
  if ($iss.Count -gt 0) {
    if (-not $v.running -and $iss.Count -ne $script:issuesSeen) { $script:issuesOpen = $true }
    $script:issuesSeen = $iss.Count
    $ui.IssuesTitle.Text = "$($iss.Count) perlu dicek nanti"
    $lines = foreach ($i in $iss) { [string][char]0x2022 + " " + $i.text + "  -  " + $i.why }
    $ui.IssueList.Text = ($lines -join [Environment]::NewLine)
    $shot = @($iss | Where-Object { $_.shot }) | Select-Object -Last 1
    $script:shot = if ($shot) { $shot.shot } else { $null }
    Set-Visible $ui.BtnShot ([bool]$script:shot)
    Set-Visible $ui.IssuesBody $script:issuesOpen
    $ui.IssuesChev.Text = if ($script:issuesOpen) { [string][char]0xE70E } else { [string][char]0xE70D }
  }

  # Tombol utama
  if ($v.running) {
    Set-Visible $ui.BtnMain $false
    $ui.BtnAlt.Content = "Hentikan"
    $ui.BtnAlt.Foreground = & $brush "#F28B82"
  } else {
    Set-Visible $ui.BtnMain $true
    $ui.BtnAlt.Foreground = & $brush "#E6E9E7"
    if ($v.canResume) { $ui.BtnMain.Content = "Lanjutkan"; $ui.BtnAlt.Content = "Pilih pelajaran" }
    else { $ui.BtnMain.Content = "Mulai"; $ui.BtnAlt.Content = $null }
  }
  Set-Visible $ui.BtnAlt ([bool]$ui.BtnAlt.Content)
  $ui.BtnMain.IsEnabled = -not $script:busy
  $ui.BtnAlt.IsEnabled = -not $script:busy

  Set-Visible $ui.Limit (-not $v.running)
  Set-Visible $ui.BtnRedo (-not $v.running)
  $ui.BtnRedo.IsEnabled = -not $script:busy
  $ui.MaxText.Text = [string]$script:max
  $ui.Last.Text = $v.last
  Set-Visible $ui.Last ($v.running -and [bool]$v.last)
  Set-Visible $ui.Body (-not $script:compact)
  $ui.BtnMin.Content = if ($script:compact) { [string][char]0xE922 } else { [string][char]0xE921 }
  $ui.BtnMin.ToolTip = if ($script:compact) { "Perluas" } else { "Ringkas" }
}

function Show-Error([string]$msg) {
  $ui.Err.Text = $msg
  Set-Visible $ui.Err ([bool]$msg)
}

function Refresh {
  try {
    $script:view = Invoke-Panel "/api/view" $null
    $script:fails = 0
  } catch {
    $script:view = $null
    $script:fails++
    if ($script:fails -ge 8) { $win.Close() }   # server panel sudah mati
  }
  # Ringkas otomatis dibatalkan kalau ada yang perlu perhatian
  if ($script:compact -and $script:view -and ($script:view.note -or -not $script:view.running)) { $script:compact = $false }
  Render
}

function Start-Bot([string]$mode) {
  Show-Error ""
  $script:busy = $true; Render
  $r = Invoke-Panel "/api/start" @{ mode = $mode; max = $script:max }
  $script:busy = $false
  if ($r.error) { Show-Error $r.error }
  Refresh
}

$ui.BtnMain.Add_Click({
  if ($script:view.canResume) { Start-Bot "resume" } else { Start-Bot "choose" }
})
$ui.BtnRedo.Add_Click({ Start-Bot "redo" })
$ui.BtnIssues.Add_Click({ $script:issuesOpen = -not $script:issuesOpen; Render })
$ui.BtnShot.Add_Click({ if ($script:shot) { Start-Process ("$Url/shot?f=" + [Uri]::EscapeDataString($script:shot)) } })
$ui.BtnAlt.Add_Click({
  if ($script:view.running) {
    $ok = [Windows.MessageBox]::Show($win, "Hentikan bot sekarang? Soal yang sedang dikerjakan bisa terpotong.", "Hentikan bot", "YesNo", "Question")
    if ($ok -eq "Yes") { Invoke-Panel "/api/stop" @{} | Out-Null; Refresh }
  } else { Start-Bot "choose" }
})
$ui.BtnNote.Add_Click({
  $n = $script:view.note
  if (-not $n) { return }
  switch ($n.kind) {
    "wait" { Invoke-Panel "/api/enter" @{} | Out-Null; Refresh }
    "help" { if ($n.shot) { Start-Process ("$Url/shot?f=" + [Uri]::EscapeDataString($n.shot)) } }
    "info" { Start-Process "$Url/settings" }
  }
})
$ui.BtnSettings.Add_Click({ Start-Process "$Url/settings" })
$ui.BtnLess.Add_Click({ if ($script:max -gt 1) { $script:max--; Render } })
$ui.BtnMore.Add_Click({ if ($script:max -lt 50) { $script:max++; Render } })
$ui.BtnMin.Add_Click({ $script:compact = -not $script:compact; Render })
$ui.BtnClose.Add_Click({ $win.Close() })

# Geser dari bagian mana pun yang bukan tombol
$ui.Card.Add_MouseLeftButtonDown({
  try { $win.DragMove(); $script:moved = $true } catch { }
})

# Posisi: pojok kanan bawah layar kerja; tinggi berubah -> tetap nempel di bawah (kecuali sudah digeser)
function Place {
  $wa = [System.Windows.SystemParameters]::WorkArea
  if (-not $script:moved) {
    $win.Left = $wa.Right - $win.ActualWidth + 2
    $win.Top = $wa.Bottom - $win.ActualHeight + 2
  } elseif ($win.Top + $win.ActualHeight -gt $wa.Bottom + 14) {
    $win.Top = [Math]::Max($wa.Top, $wa.Bottom - $win.ActualHeight + 14)
  }
}
$win.Add_SizeChanged({ Place })
$win.Add_ContentRendered({ Place })

$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromSeconds(1)
$timer.Add_Tick({ Refresh })
$win.Add_Loaded({ Refresh; $timer.Start() })
$win.Add_Closed({ $timer.Stop() })

$win.ShowDialog() | Out-Null
