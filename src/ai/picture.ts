export type PictureRequest = { holiday: string; businessType: string }

/** Draws a picture from a short description. It is given no photos, names or other business data. */
export interface Illustrator {
  picture(request: PictureRequest): Promise<Buffer>
}

export class PictureError extends Error {
  constructor() {
    super('The picture could not be made')
  }
}
