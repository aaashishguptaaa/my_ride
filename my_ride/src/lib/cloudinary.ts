import { v2 as cloudinary } from 'cloudinary';

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

export interface UploadedAsset {
  url: string;
  publicId: string;
  resourceType: string;
}

export const uploadAssetOnCloudinary = async (file: Blob): Promise<UploadedAsset | null> => {
  if (!file) {
    return null;
  }
  try {
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    return new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          resource_type: 'auto',
        },
        (error, result) => {
          if (error) {
            reject(error);
          } else if (result?.secure_url && result?.public_id) {
            resolve({
              url: result.secure_url,
              publicId: result.public_id,
              resourceType: result.resource_type || 'image',
            });
          } else {
            resolve(null);
          }
        }
      );

      uploadStream.end(buffer);
    });
  } catch (error) {
    console.log(error);
    return null;
  }
};

const uploadOnCloudinary = async (file: Blob): Promise<string | null> => {
  const asset = await uploadAssetOnCloudinary(file);
  return asset?.url ?? null;
};

export async function deleteCloudinaryAsset(
  publicId?: string | null,
  resourceType = 'image'
): Promise<void> {
  if (!publicId || typeof publicId !== 'string') return;
  try {
    await cloudinary.uploader.destroy(publicId, { resource_type: resourceType });
  } catch (error) {
    console.error('Cloudinary cleanup error:', error);
  }
}

export async function deleteFromCloudinary(url?: string | null): Promise<void> {
  if (!url || typeof url !== 'string') return;
  try {
    const parsed = new URL(url);
    const typeMatch = parsed.pathname.match(/\/(image|raw|video)\/upload\/(?:v\d+\/)?(.+)$/);
    if (!typeMatch) return;
    const [, resourceType, rawPath] = typeMatch;
    // Raw assets include their file extension inside their Cloudinary public_id.
    const publicId = resourceType === 'raw' ? rawPath : rawPath.replace(/\.[^.]+$/, '');
    if (!publicId) return;
    await cloudinary.uploader.destroy(publicId, { resource_type: resourceType });
  } catch (error) {
    console.error('Cloudinary cleanup error:', error);
  }
}

export default uploadOnCloudinary;
