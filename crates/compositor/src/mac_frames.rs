//! L'axe DÉCODAGE du backend « CPU-like » macOS : une frame libavcodec en mémoire système
//! devient une `CVPixelBufferRef` NV12, présentée exactement comme si VideoToolbox l'avait
//! produite.
//!
//! Équivalent macOS de `cpu_frames_windows.rs`. Sur macOS ce chemin est rarement emprunté
//! (VideoToolbox couvre H.264/H.265 8/10 bits sur chaque Mac supporté), mais on garde
//! le module pour deux raisons : (1) cohérence d'API avec `cpu_frames_windows.rs`,
//! `pipeline.rs` garde la même mécanique pour la symétrie ; (2) robustesse — si
//! VideoToolbox refuse un flux (codec hors spec, profil non supporté), le repli logiciel
//! est la sortie de secours avant l'erreur finale.
//!
//! # Frame seam (cf. `cpu_frames_windows.rs:11-16`)
//!
//! Le contrat tenu ici est minuscule et c'est ce qui rend le tout iso avec le GPU :
//! `compositor::nv12_srvs()` et `compositor::tex_dims()` lisent quatre champs :
//!   - `data[0]` : `CVPixelBufferRef` (IOSurface-backed, NV12) — opaque côté Rust,
//!     l'interprétation se fait dans `compositor_macos::nv12_srvs` via CVMetalTextureCache,
//!   - `data[1]` : 0 (pas d'array côté CoreVideo ; chaque frame est son propre buffer),
//!   - `width`/`height` : dimensions visibles.
//!
//! # Pourquoi IOSurface n'est PAS optionnel
//!
//! `CVMetalTextureCacheCreateTextureFromImage` REFUSE un `CVPixelBuffer` qui n'est pas
//! IOSurface-backed : c'est l'IOSurface qui est la mémoire partagée CPU/GPU. Créer le
//! buffer avec `attributes = NULL` (ce que faisait la première version, en le documentant
//! comme un « scaffold » à compléter plus tard) donne une allocation malloc ordinaire, et
//! chaque frame décodée en logiciel échouait donc au moment de devenir une texture. Les
//! attributs ci-dessous — `IOSurfaceProperties` + `MetalCompatibility` — sont ce qui rend
//! ce chemin fonctionnel, pas une optimisation.
//!
//! Le format AVFrame posé sur `present` est `AV_PIX_FMT_D3D11` comme pour le chemin
//! Windows : c'est un sentinel « buffer GPU natif dans data[0] », et ffmpeg n'inspecte
//! jamais ce champ dans notre pipeline (la frame n'est jamais passée à un encodeur
//! logiciel ni à un muxer ; seul `compositor_macos::nv12_srvs` la lit).

use crate::d3d::Gpu;
use crate::ffi::*;
use anyhow::{bail, Result};
use core_foundation::base::TCFType;
use core_foundation::boolean::CFBoolean;
use core_foundation::dictionary::CFDictionary;
use core_foundation::string::{CFString, CFStringRef};
use std::ptr;

/// Le flag d'algorithme de swscale. Bindgen ne génère pas les `SWS_*` d'algorithme (des
/// macros), et leurs valeurs sont figées par l'ABI de libswscale. `POINT` (plus proche
/// voisin) est le choix honnête : la conversion se fait à dimensions ÉGALES, donc aucun
/// rééchantillonnage n'a lieu — seul le convertisseur de format travaille, et le filtre
/// choisi n'a aucun effet sur la sortie.
const SWS_POINT: i32 = 0x10;

/// Tag CoreVideo pour NV12 limited range. `kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange`.
const K_CV_PIXEL_FORMAT_TYPE_420_Y_P_C_B_CR_8_BI_PLANAR_VIDEO_RANGE: u32 = 0x34323076;

/// Newtype safe Rust pour `CVPixelBufferRef` (`*mut __CVPixelBuffer`). CoreVideo n'a pas
/// de binding Rust stable et officiel ; on parle à CoreFoundation directement avec les
/// conventions `CFTypeRef` (compté en références, type-erased).
#[repr(transparent)]
pub(crate) struct CVPixelBufferRef(ptr::NonNull<std::ffi::c_void>);

unsafe impl Send for CVPixelBufferRef {}
unsafe impl Sync for CVPixelBufferRef {}

impl Clone for CVPixelBufferRef {
    /// `Clone` DOIT retenir. Un `#[derive(Clone)]` sur un type dont le `Drop` fait
    /// `CVPixelBufferRelease` copie le pointeur sans toucher au compteur : deux `Drop`
    /// pour un seul `retain`, donc un double-release et un buffer libéré sous le GPU.
    fn clone(&self) -> Self {
        unsafe { CVPixelBufferRetain(self.0.as_ptr()) };
        CVPixelBufferRef(self.0)
    }
}

impl CVPixelBufferRef {
    pub fn as_ptr(&self) -> *mut std::ffi::c_void {
        self.0.as_ptr()
    }
}

impl Drop for CVPixelBufferRef {
    fn drop(&mut self) {
        unsafe { CVPixelBufferRelease(self.0.as_ptr()) };
    }
}

#[link(name = "CoreVideo", kind = "framework")]
extern "C" {
    fn CVPixelBufferRetain(p: *mut std::ffi::c_void) -> *mut std::ffi::c_void;
    fn CVPixelBufferRelease(p: *mut std::ffi::c_void);
    fn CVPixelBufferCreate(
        allocator: *const std::ffi::c_void,
        width: usize,
        height: usize,
        pixel_format_type: u32,
        attributes: *const std::ffi::c_void, // CFDictionaryRef
        pixel_buffer_out: *mut *mut std::ffi::c_void,
    ) -> i32; // CVReturn; 0 = success
    fn CVPixelBufferLockBaseAddress(p: *mut std::ffi::c_void, lock_flags: u64) -> i32;
    fn CVPixelBufferUnlockBaseAddress(p: *mut std::ffi::c_void, lock_flags: u64) -> i32;
    fn CVPixelBufferGetBaseAddressOfPlane(p: *mut std::ffi::c_void, plane_index: usize) -> *mut u8;
    fn CVPixelBufferGetBytesPerRowOfPlane(p: *mut std::ffi::c_void, plane_index: usize) -> usize;

    static kCVPixelBufferIOSurfacePropertiesKey: CFStringRef;
    static kCVPixelBufferMetalCompatibilityKey: CFStringRef;
}

/// Crée un `CVPixelBufferRef` NV12 IOSurface-backed, dimensions paires `(w, h)`.
///
/// NV12 impose des dimensions paires : on arrondit AU-DESSUS pour le buffer et on
/// laisse `present.width/height` aux dimensions visibles — c'est le même écart
/// texture/visible que produit l'alignement macrobloc de D3D11VA (1080 → 1088).
unsafe fn create_nv12_pixel_buffer(w: usize, h: usize) -> Result<CVPixelBufferRef> {
    // `{ IOSurfaceProperties: {}, MetalCompatibility: true }` — un dictionnaire
    // IOSurface vide suffit à demander le backing, `MetalCompatibility` fait valider
    // par CoreVideo que le résultat est utilisable depuis Metal.
    let io_surface_props: CFDictionary<CFString, CFString> = CFDictionary::from_CFType_pairs(&[]);
    let attributes = CFDictionary::from_CFType_pairs(&[
        (
            CFString::wrap_under_get_rule(kCVPixelBufferIOSurfacePropertiesKey).as_CFType(),
            io_surface_props.as_CFType(),
        ),
        (
            CFString::wrap_under_get_rule(kCVPixelBufferMetalCompatibilityKey).as_CFType(),
            CFBoolean::true_value().as_CFType(),
        ),
    ]);

    let mut pixel_buffer: *mut std::ffi::c_void = ptr::null_mut();
    let status = CVPixelBufferCreate(
        ptr::null(), // default allocator
        w,
        h,
        K_CV_PIXEL_FORMAT_TYPE_420_Y_P_C_B_CR_8_BI_PLANAR_VIDEO_RANGE,
        attributes.as_concrete_TypeRef() as *const std::ffi::c_void,
        &mut pixel_buffer,
    );
    if status != 0 {
        bail!("CVPixelBufferCreate NV12 {w}x{h} a échoué avec CVReturn={status}");
    }
    if pixel_buffer.is_null() {
        bail!("CVPixelBufferCreate NV12 {w}x{h} a renvoyé un pointeur nul");
    }
    Ok(CVPixelBufferRef(ptr::NonNull::new_unchecked(pixel_buffer)))
}

/// Source de frames du backend « CPU-like » macOS. Mêmes champs que
/// `cpu_frames_windows::CpuFrames`, à l'exception près que la cible d'upload est un
/// `CVPixelBufferRef` (IOSurface-backed) plutôt qu'une `ID3D11Texture2D`.
const PIXEL_BUFFER_RING_LEN: usize = 4;

pub(crate) struct CpuFrames {
    /// Conserve le `MTLDevice` vivant pour la durée du `CpuFrames`. Le `Drop` de
    /// `metal::Device` fait le `release` ObjC ; pas de libération manuelle nécessaire.
    _gpu: Gpu,
    sws: *mut SwsContext,
    /// `(w, h, format source)` du contexte swscale courant. Reconstruit au changement.
    sws_key: (i32, i32, i32),
    /// Ring de `CVPixelBufferRef` IOSurface-backed (4 slots) pour autoriser jusqu'à 3 frames
    /// en vol dans le pipeline GPU asynchrone sans écraser un buffer en cours de lecture.
    pixel_buffers: Vec<CVPixelBufferRef>,
    ring_idx: usize,
    pixel_buffer_dims: (u32, u32),
    /// La frame remise au compositor. Ne possède aucun pixel : `data[0]` pointe le
    /// `CVPixelBufferRef` opaque (comme `data[0]` pointerait un `ID3D11Texture2D*` sur
    /// Windows).
    present: *mut AVFrame,
}

impl CpuFrames {
    pub(crate) fn new(gpu: &Gpu) -> Result<CpuFrames> {
        let present = unsafe { av_frame_alloc() };
        if present.is_null() {
            bail!("av_frame_alloc (mac_frames)");
        }
        Ok(CpuFrames {
            _gpu: Gpu {
                device: gpu.device.clone(),
                context: gpu.context.clone(),
                backend: gpu.backend,
                feature_level: gpu.feature_level,
            },
            sws: ptr::null_mut(),
            sws_key: (0, 0, -1),
            pixel_buffers: Vec::new(),
            ring_idx: 0,
            pixel_buffer_dims: (0, 0),
            present,
        })
    }

    /// Convertit `src` (sortie décodeur, mémoire système) en NV12, l'uploade dans le prochain
    /// `CVPixelBufferRef` du ring, et rend la frame de présentation.
    pub(crate) unsafe fn present(&mut self, src: *mut AVFrame) -> Result<*mut AVFrame> {
        if src.is_null() {
            bail!("mac_frames::present: frame source nulle");
        }
        let (w, h) = ((*src).width, (*src).height);
        if w <= 0 || h <= 0 {
            bail!("frame décodée sans dimensions ({w}x{h})");
        }
        if (*src).format != AVPixelFormat::AV_PIX_FMT_NV12 as i32 {
            self.ensure_sws(w, h, (*src).format)?;
        }
        self.upload(src, w, h)?;
        Ok(self.present)
    }

    unsafe fn ensure_sws(&mut self, w: i32, h: i32, src_fmt: i32) -> Result<()> {
        let key = (w, h, src_fmt);
        if self.sws_key == key && !self.sws.is_null() {
            return Ok(());
        }
        if !self.sws.is_null() {
            sws_freeContext(self.sws);
        }
        self.sws = sws_getContext(
            w,
            h,
            src_fmt as AVPixelFormat::Type,
            w,
            h,
            AVPixelFormat::AV_PIX_FMT_NV12,
            SWS_POINT,
            ptr::null_mut(),
            ptr::null_mut(),
            ptr::null(),
        );
        if self.sws.is_null() {
            bail!("sws_getContext {w}x{h} fmt {src_fmt} → NV12");
        }
        self.sws_key = key;
        Ok(())
    }

    /// (Re)crée le ring de `CVPixelBufferRef` NV12 IOSurface-backed si les dimensions ont changé.
    unsafe fn ensure_pixel_buffers(&mut self, w: i32, h: i32) -> Result<()> {
        let dims = ((w as u32 + 1) & !1, (h as u32 + 1) & !1);
        if self.pixel_buffers.len() == PIXEL_BUFFER_RING_LEN && self.pixel_buffer_dims == dims {
            return Ok(());
        }
        let mut ring = Vec::with_capacity(PIXEL_BUFFER_RING_LEN);
        for _ in 0..PIXEL_BUFFER_RING_LEN {
            ring.push(create_nv12_pixel_buffer(dims.0 as usize, dims.1 as usize)?);
        }
        self.pixel_buffers = ring;
        self.ring_idx = 0;
        self.pixel_buffer_dims = dims;
        Ok(())
    }

    /// Convertit la frame source directement dans le `CVPixelBufferRef` IOSurface-backed
    /// (sans tampon intermédiaire NV12), ou copie directement les plans si déjà NV12.
    unsafe fn upload(&mut self, src: *mut AVFrame, w: i32, h: i32) -> Result<()> {
        self.ensure_pixel_buffers(w, h)?;
        let slot = self.ring_idx;
        self.ring_idx = (self.ring_idx + 1) % self.pixel_buffers.len();
        let pixel_buffer_ptr = self.pixel_buffers[slot].as_ptr();

        // Lock pour accès CPU direct au backing store IOSurface.
        let lock_status = CVPixelBufferLockBaseAddress(pixel_buffer_ptr, 0);
        if lock_status != 0 {
            bail!("CVPixelBufferLockBaseAddress a renvoyé CVReturn={lock_status}");
        }
        let base = CVPixelBufferGetBaseAddressOfPlane(pixel_buffer_ptr, 0);
        let bytes_per_row_y = CVPixelBufferGetBytesPerRowOfPlane(pixel_buffer_ptr, 0);
        let uv_base = CVPixelBufferGetBaseAddressOfPlane(pixel_buffer_ptr, 1);
        let bytes_per_row_uv = CVPixelBufferGetBytesPerRowOfPlane(pixel_buffer_ptr, 1);

        if base.is_null() || uv_base.is_null() {
            CVPixelBufferUnlockBaseAddress(pixel_buffer_ptr, 0);
            bail!("CVPixelBufferLockBaseAddress a renvoyé des plans nuls");
        }

        if (*src).format == AVPixelFormat::AV_PIX_FMT_NV12 as i32 {
            let src_y = (*src).data[0];
            let src_uv = (*src).data[1];
            let sp_y = (*src).linesize[0] as usize;
            let sp_uv = (*src).linesize[1] as usize;
            let (tex_w, tex_h) = (
                self.pixel_buffer_dims.0 as usize,
                self.pixel_buffer_dims.1 as usize,
            );
            let y_row = tex_w.min(sp_y).min(bytes_per_row_y);
            for y in 0..tex_h.min(h as usize) {
                ptr::copy_nonoverlapping(src_y.add(y * sp_y), base.add(y * bytes_per_row_y), y_row);
            }
            let uv_row = tex_w.min(sp_uv).min(bytes_per_row_uv);
            for y in 0..(tex_h / 2).min((h as usize).div_ceil(2)) {
                ptr::copy_nonoverlapping(
                    src_uv.add(y * sp_uv),
                    uv_base.add(y * bytes_per_row_uv),
                    uv_row,
                );
            }
        } else {
            let dst_data: [*mut u8; 4] = [base, uv_base, ptr::null_mut(), ptr::null_mut()];
            let dst_stride: [i32; 4] = [bytes_per_row_y as i32, bytes_per_row_uv as i32, 0, 0];
            let converted = sws_scale(
                self.sws,
                (*src).data.as_ptr() as *const *const u8,
                (*src).linesize.as_ptr(),
                0,
                h,
                dst_data.as_ptr(),
                dst_stride.as_ptr(),
            );
            if converted <= 0 {
                CVPixelBufferUnlockBaseAddress(pixel_buffer_ptr, 0);
                bail!("sws_scale a converti {converted} lignes");
            }
        }

        CVPixelBufferUnlockBaseAddress(pixel_buffer_ptr, 0);

        // Le contrat que lit le compositor : `compositor_macos::nv12_srvs` sait qu'un
        // `AV_PIX_FMT_D3D11` sur macOS veut dire « CVPixelBufferRef dans data[0] ».
        // Le buffer reste possédé par `self.pixel_buffers` ; `av_frame_free` ignore
        // `data[0]` parce qu'on n'a attaché aucun `buf[]`.
        (*self.present).data[0] = pixel_buffer_ptr as *mut u8;
        (*self.present).data[1] = ptr::null_mut(); // pas d'array sur CoreVideo
        (*self.present).width = w;
        (*self.present).height = h;
        (*self.present).format = AVPixelFormat::AV_PIX_FMT_D3D11 as i32;
        // Le compositor lit `best_effort_timestamp`/`pts` sur la frame présentée : les
        // reporter depuis la source, sinon toute la timeline se croit à t=0.
        (*self.present).pts = (*src).pts;
        (*self.present).best_effort_timestamp = (*src).best_effort_timestamp;
        Ok(())
    }

    /// La frame de présentation courante (jamais nulle) — symétrie d'API avec
    /// `cpu_frames_windows::CpuFrames::current`.
    pub(crate) fn current(&self) -> *mut AVFrame {
        self.present
    }

    /// Le `CVPixelBufferRef` de la dernière frame présentée, retenu. Le caller doit le
    /// dropper (son `Drop` fait le `CVPixelBufferRelease` correspondant).
    pub(crate) fn current_pixel_buffer(&self) -> Option<CVPixelBufferRef> {
        if self.pixel_buffers.is_empty() {
            return None;
        }
        let prev = (self.ring_idx + self.pixel_buffers.len() - 1) % self.pixel_buffers.len();
        self.pixel_buffers.get(prev).cloned()
    }
}

impl Drop for CpuFrames {
    fn drop(&mut self) {
        unsafe {
            // `present` n'a que des pointeurs empruntés : les remettre à zéro avant de
            // libérer, pour qu'aucun code ffmpeg ne croie posséder le CVPixelBuffer.
            (*self.present).data[0] = ptr::null_mut();
            (*self.present).data[1] = ptr::null_mut();
            av_frame_free(&mut self.present);
            if !self.sws.is_null() {
                sws_freeContext(self.sws);
            }
            // Les `CVPixelBufferRef` sont retenus dans `self.pixel_buffers` ; leur Drop fait
            // le release CoreFoundation.
        }
    }
}
